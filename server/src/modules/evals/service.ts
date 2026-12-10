import { z } from 'zod';
import {
  Severity,
  type EvalCaseDetail,
  type EvalCaseFromFindingInput,
  type EvalCaseList,
  type EvalCaseSaveResult,
  type EvalCaseSummary,
  type EvalCaseTarget,
  type EvalExpectation,
  type EvalExpectationPatch,
  type EvalRun,
  type EvalRunConfig,
  type EvalRunDetail,
  type UnifiedDiff,
} from '@devdigest/shared';
import { ConflictError, NotFoundError, PayloadTooLargeError, ValidationError } from '../../platform/errors.js';
import { parseUnifiedDiff } from '../../platform/diff-parser.js';
import { loadDiff } from '../reviews/diff-loader.js';
import type { WarnLogger } from '../_shared/ports.js';
import type { EvalCaseRecord, EvalExpectationRecord } from '../_shared/records.js';
import {
  DIFF_SNAPSHOT_CAP_BYTES,
  INTERRUPTED,
  MAX_RUN_CASES,
  PR_DESCRIPTION_CAP,
  RECENT_RUNS_LIMIT,
} from './constants.js';
import {
  defaultCaseName,
  findingKindOf,
  snapshotCases,
  snapshotHash,
  toCaseResult,
  toEvalRun,
  validateExpectation,
} from './helpers.js';
import type {
  EvalCaseStore,
  EvalCaseWithExpectations,
  EvalExpectationChanges,
  EvalGit,
  EvalRunStore,
  EvalRunner,
  EvalSkillResolver,
  EvalSourceReader,
  FindingSource,
} from './ports.js';

/**
 * SPEC-03 — the eval pipeline use cases. Cases: turn an accepted / dismissed finding into an
 * expectation of the agent's case for that PR at its head commit (AC-2 – AC-8a), list, read, edit,
 * confirm and delete (AC-6, AC-9 – AC-12). Every change bumps the agent's dataset version in the
 * same transaction (AC-11). Runs: snapshot the dataset + config on POST and start the executor
 * without awaiting it (AC-13, AC-18, AC-19, NFR-2); history, detail and the dashboard (AC-31).
 */

export interface EvalServiceDeps {
  cases: EvalCaseStore;
  sources: EvalSourceReader;
  git: EvalGit;
  runs: EvalRunStore;
  skills: EvalSkillResolver;
  executor: EvalRunner;
  log?: WarnLogger;
}

/** `eval_cases.input_meta`, as written by this module and the seed. */
const CaseMeta = z.object({
  repo_full_name: z.string(),
  pr_number: z.number().int(),
  source: z.enum(['finding', 'seed']).optional(),
});

/** Agent and source data of a finding that may become an expectation. */
interface ResolvedSource extends FindingSource {
  agentId: string;
}

function toExpectation(e: EvalExpectationRecord): EvalExpectation {
  return {
    id: e.id,
    case_id: e.caseId,
    kind: e.kind,
    status: e.status,
    file: e.file,
    start_line: e.startLine,
    end_line: e.endLine,
    title: e.title,
    severity: e.severity,
    finding_kind: findingKindOf(e.findingKind),
    source: e.source,
    source_finding_id: e.sourceFindingId,
  };
}

function toSummary(c: EvalCaseRecord, exps: EvalExpectationRecord[]): EvalCaseSummary {
  const meta = CaseMeta.safeParse(c.inputMeta);
  const confirmed = exps.filter((e) => e.status === 'confirmed');
  return {
    id: c.id,
    agent_id: c.agentId ?? c.ownerId,
    name: c.name,
    source_pr: meta.success
      ? { id: c.sourcePrId, number: meta.data.pr_number, repo_full_name: meta.data.repo_full_name }
      : null,
    head_sha: c.headSha,
    must_find_count: confirmed.filter((e) => e.kind === 'must_find').length,
    must_not_flag_count: confirmed.filter((e) => e.kind === 'must_not_flag').length,
    has_draft: exps.some((e) => e.status === 'draft'),
    created_at: c.createdAt.toISOString(),
  };
}

function toDetail({ case: c, expectations }: EvalCaseWithExpectations): EvalCaseDetail {
  return {
    ...toSummary(c, expectations),
    diff: c.inputDiff ?? '',
    pr_description: c.prDescription,
    expectations: expectations.map(toExpectation),
  };
}

function caseAgentId(c: EvalCaseRecord): string {
  return c.agentId ?? c.ownerId;
}

function rejectInvalid(diff: UnifiedDiff, exp: Parameters<typeof validateExpectation>[1]): void {
  const reason = validateExpectation(diff, exp);
  if (reason) throw new ValidationError(reason, { reason });
}

export class EvalService {
  constructor(private deps: EvalServiceDeps) {}

  // ---------------------------------------------------------------- from a finding

  /** What the Turn-into-eval-case dialog shows before Save; reads only (AC-2). */
  async previewFromFinding(workspaceId: string, findingId: string): Promise<EvalCaseTarget> {
    const src = await this.resolveSource(workspaceId, findingId);
    const [existing, holder] = await Promise.all([
      this.deps.cases.findCaseForPr(workspaceId, src.agentId, src.pull.id, src.pull.headSha),
      this.deps.cases.caseHoldingFinding(workspaceId, findingId),
    ]);
    return {
      finding_id: findingId,
      existing_case: existing ? { id: existing.id, name: existing.name } : null,
      suggested_name: defaultCaseName(src.repo.fullName, src.pull.number, src.pull.headSha),
      already_in: holder ? { case_id: holder.id, case_name: holder.name } : null,
    };
  }

  /**
   * Save the reviewed expectation (AC-3 – AC-8a): into the agent's case for this PR at its head
   * commit, or a new case holding the PR's diff + description as they are now. `must_find` is
   * stored confirmed, `must_not_flag` as a draft (AC-5).
   */
  async saveFromFinding(
    workspaceId: string,
    findingId: string,
    input: EvalCaseFromFindingInput,
  ): Promise<EvalCaseSaveResult> {
    const src = await this.resolveSource(workspaceId, findingId);
    const { cases } = this.deps;
    await this.rejectIfTaken(cases, workspaceId, findingId);

    const findingKind = findingKindOf(src.finding.kind);
    const location = {
      file: input.file,
      start_line: input.start_line,
      end_line: input.end_line,
      finding_kind: findingKind,
    };

    const existing = await cases.findCaseForPr(workspaceId, src.agentId, src.pull.id, src.pull.headSha);
    let diffRaw: string;
    if (existing) {
      // AC-4: the case's snapshot stays as it is; the expectation must fit it.
      diffRaw = existing.inputDiff ?? '';
      rejectInvalid(parseUnifiedDiff(diffRaw), location);
    } else {
      const diff = await loadDiff(this.deps.git, this.deps.sources, src.pull, src.repo);
      const size = Buffer.byteLength(diff.raw, 'utf8');
      if (size > DIFF_SNAPSHOT_CAP_BYTES) {
        throw new PayloadTooLargeError(
          `The PR diff is ${size} bytes; an eval case snapshot is capped at ${DIFF_SNAPSHOT_CAP_BYTES} bytes (256 KB)`,
          { cap_bytes: DIFF_SNAPSHOT_CAP_BYTES, size_bytes: size },
        );
      }
      diffRaw = diff.raw;
      rejectInvalid(diff, location);
    }

    const severity = input.severity ?? Severity.safeParse(src.finding.severity).data ?? null;
    const saved = await cases.atomically(async (tx) => {
      const target =
        (await tx.findCaseForPr(workspaceId, src.agentId, src.pull.id, src.pull.headSha)) ??
        (await tx.insertCaseIfAbsent({
          workspaceId,
          agentId: src.agentId,
          sourcePrId: src.pull.id,
          headSha: src.pull.headSha,
          name:
            input.case_name ??
            defaultCaseName(src.repo.fullName, src.pull.number, src.pull.headSha),
          inputDiff: diffRaw,
          inputMeta: { repo_full_name: src.repo.fullName, pr_number: src.pull.number, source: 'finding' },
          prDescription: src.pull.body ? src.pull.body.slice(0, PR_DESCRIPTION_CAP) : null,
        })) ??
        // A concurrent save may have created this PR's case between the two statements.
        (await tx.findCaseForPr(workspaceId, src.agentId, src.pull.id, src.pull.headSha));
      if (!target) {
        throw new ConflictError(
          `An eval case named "${input.case_name ?? ''}" already exists for this agent`,
          { field: 'name' },
        );
      }
      const exp = await tx.insertExpectation(target.id, {
        kind: input.kind,
        status: input.kind === 'must_find' ? 'confirmed' : 'draft',
        file: input.file,
        startLine: input.start_line,
        endLine: input.end_line,
        title: input.title,
        severity,
        findingKind,
        source: 'finding',
        sourceFindingId: findingId,
      });
      if (!exp) {
        // Lost a race with a concurrent save of the same finding (AC-7, EC-2): roll back.
        await this.rejectIfTaken(tx, workspaceId, findingId);
        throw new ConflictError('This finding is already an expectation of an eval case');
      }
      const version = await tx.bumpDataset(workspaceId, src.agentId);
      return { caseId: target.id, expectationId: exp.id, version };
    });

    const detail = await cases.getCase(workspaceId, saved.caseId);
    if (!detail) throw new NotFoundError('Eval case not found');
    return { case: toDetail(detail), expectation_id: saved.expectationId, dataset_version: saved.version };
  }

  // ---------------------------------------------------------------- dataset

  async listCases(workspaceId: string, agentId: string): Promise<EvalCaseList> {
    const agent = await this.deps.sources.getAgent(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    const [rows, version] = await Promise.all([
      this.deps.cases.listCases(workspaceId, agentId),
      this.deps.cases.datasetVersion(agentId),
    ]);
    return {
      dataset_version: version,
      runnable_cases: rows.filter((r) => r.expectations.some((e) => e.status === 'confirmed')).length,
      cases: rows.map((r) => toSummary(r.case, r.expectations)),
    };
  }

  async getCase(workspaceId: string, caseId: string): Promise<EvalCaseDetail> {
    return toDetail(await this.requireCase(workspaceId, caseId));
  }

  async renameCase(workspaceId: string, caseId: string, name: string): Promise<EvalCaseDetail> {
    const current = await this.requireCase(workspaceId, caseId);
    if (current.case.name === name) return toDetail(current);
    await this.deps.cases.atomically(async (tx) => {
      await tx.renameCase(workspaceId, caseId, name);
      await tx.bumpDataset(workspaceId, caseAgentId(current.case));
    });
    return this.getCase(workspaceId, caseId);
  }

  async deleteCase(workspaceId: string, caseId: string): Promise<void> {
    const current = await this.requireCase(workspaceId, caseId);
    await this.deps.cases.atomically(async (tx) => {
      await tx.deleteCase(workspaceId, caseId);
      await tx.bumpDataset(workspaceId, caseAgentId(current.case));
    });
  }

  /** Edit kind, file, lines or title; the merged expectation is re-checked against the case diff. */
  async patchExpectation(
    workspaceId: string,
    expectationId: string,
    patch: EvalExpectationPatch,
  ): Promise<EvalExpectation> {
    const { expectation, case: c } = await this.requireExpectation(workspaceId, expectationId);
    const changes: EvalExpectationChanges = {
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.file !== undefined ? { file: patch.file } : {}),
      ...(patch.start_line !== undefined ? { startLine: patch.start_line } : {}),
      ...(patch.end_line !== undefined ? { endLine: patch.end_line } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
    };
    if (Object.keys(changes).length === 0) return toExpectation(expectation);
    const merged = { ...expectation, ...changes };
    rejectInvalid(parseUnifiedDiff(c.inputDiff ?? ''), {
      file: merged.file,
      start_line: merged.startLine,
      end_line: merged.endLine,
      finding_kind: merged.findingKind,
    });
    const row = await this.deps.cases.atomically(async (tx) => {
      const updated = await tx.updateExpectation(expectationId, changes);
      await tx.bumpDataset(workspaceId, caseAgentId(c));
      return updated;
    });
    return toExpectation(row);
  }

  /** AC-6: a draft becomes confirmed (and so part of the next run's snapshot). */
  async confirmExpectation(workspaceId: string, expectationId: string): Promise<EvalExpectation> {
    const { expectation, case: c } = await this.requireExpectation(workspaceId, expectationId);
    if (expectation.status === 'confirmed') return toExpectation(expectation);
    const row = await this.deps.cases.atomically(async (tx) => {
      const updated = await tx.updateExpectation(expectationId, { status: 'confirmed' });
      await tx.bumpDataset(workspaceId, caseAgentId(c));
      return updated;
    });
    return toExpectation(row);
  }

  async deleteExpectation(workspaceId: string, expectationId: string): Promise<void> {
    const { case: c } = await this.requireExpectation(workspaceId, expectationId);
    await this.deps.cases.atomically(async (tx) => {
      await tx.deleteExpectation(expectationId);
      await tx.bumpDataset(workspaceId, caseAgentId(c));
    });
  }

  // ---------------------------------------------------------------- runs

  /**
   * The cases together with the dataset version they belong to. Every case change commits with
   * its version bump, so an unchanged version before and after the read means no change landed
   * in between and the copy matches that version (NFR-7).
   */
  private async readDatasetConsistently(workspaceId: string, agentId: string) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await this.deps.cases.datasetVersion(agentId);
      const rows = await this.deps.cases.listCases(workspaceId, agentId);
      const after = await this.deps.cases.datasetVersion(agentId);
      if (before === after) return { rows, datasetVersion: after };
    }
    throw new ConflictError('The dataset changed while the run was being prepared; try again');
  }

  /**
   * AC-13: store a queued run holding a copy of every case with a confirmed expectation, the
   * dataset version, a hash of the copy and the agent's full configuration (skills resolved now),
   * then start it in the background and return before any model call.
   */
  async startRun(workspaceId: string, agentId: string): Promise<EvalRun> {
    const agent = await this.deps.sources.getAgent(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    const { rows, datasetVersion } = await this.readDatasetConsistently(workspaceId, agentId);
    const snapshot = snapshotCases(rows);
    if (snapshot.length === 0) {
      throw new ValidationError('The agent has no eval case with a confirmed expectation', {
        reason: 'no_runnable_cases',
      });
    }
    if (snapshot.length > MAX_RUN_CASES) {
      throw new ValidationError(
        `The dataset has ${snapshot.length} runnable cases; one run takes at most ${MAX_RUN_CASES}`,
        { reason: 'too_many_cases', count: snapshot.length, max: MAX_RUN_CASES },
      );
    }

    const config: EvalRunConfig = {
      provider: agent.provider,
      model: agent.model,
      system_prompt: agent.systemPrompt,
      strategy: agent.strategy,
      agent_version: agent.version,
      skills: await this.resolveSkills(workspaceId, agentId),
    };
    const run = await this.deps.runs.insertRun({
      workspaceId,
      agentId,
      provider: agent.provider,
      model: agent.model,
      agentVersion: agent.version,
      config,
      datasetVersion,
      snapshot,
      snapshotHash: snapshotHash(snapshot),
      caseCount: snapshot.length,
    });

    // Fire-and-forget, like POST /pulls/:id/review: the executor never throws (it ends the run
    // `failed` itself); the catch only guards against a broken store.
    void this.deps.executor.execute(run.id).catch((err: unknown) => {
      this.deps.log?.warn({ runId: run.id, err: (err as Error).message }, 'eval run crashed');
    });
    return toEvalRun(run, agent.name);
  }

  /** The agent's run history, newest first (AC-27). */
  async listRuns(workspaceId: string, agentId: string): Promise<EvalRun[]> {
    const agent = await this.deps.sources.getAgent(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    const rows = await this.deps.runs.listRuns(workspaceId, agentId);
    return rows.map((r) => toEvalRun(r.run, r.agentName));
  }

  async getRun(workspaceId: string, runId: string): Promise<EvalRunDetail> {
    const row = await this.deps.runs.getRun(workspaceId, runId);
    if (!row) throw new NotFoundError('Eval run not found');
    const results = await this.deps.runs.getResults(runId);
    return { ...toEvalRun(row.run, row.agentName), results: results.map(toCaseResult) };
  }

  /** AC-31: the workspace's most recent runs across all agents, newest first. */
  async recentRuns(workspaceId: string, limit = RECENT_RUNS_LIMIT): Promise<EvalRun[]> {
    const rows = await this.deps.runs.recentRuns(workspaceId, Math.min(limit, RECENT_RUNS_LIMIT));
    return rows.map((r) => toEvalRun(r.run, r.agentName));
  }

  /** EC-14 (boot): queued / running runs of a dead process end `failed` with "interrupted". */
  async reapStale(): Promise<number> {
    return this.deps.runs.reapStale(INTERRUPTED);
  }

  // ---------------------------------------------------------------- internals

  /** Enabled skills in link order; a lookup failure degrades to none (Module Interactions). */
  private async resolveSkills(workspaceId: string, agentId: string): Promise<EvalRunConfig['skills']> {
    try {
      return await this.deps.skills.enabledForAgent(workspaceId, agentId);
    } catch (err) {
      this.deps.log?.warn({ agentId, err: (err as Error).message }, 'eval run: skills lookup failed');
      return [];
    }
  }

  /** The finding, its agent and PR; only an accepted or dismissed finding of an agent's review. */
  private async resolveSource(workspaceId: string, findingId: string): Promise<ResolvedSource> {
    const src = await this.deps.sources.findingSource(workspaceId, findingId);
    if (!src) throw new NotFoundError('Finding not found');
    const agentId = src.review.agentId;
    if (!agentId) throw new ValidationError("The finding's review has no agent", { reason: 'no_agent' });
    const agent = await this.deps.sources.getAgent(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    if (!src.finding.acceptedAt && !src.finding.dismissedAt) {
      throw new ValidationError('Only an accepted or dismissed finding can become an eval case', {
        reason: 'not_judged',
      });
    }
    return { ...src, agentId };
  }

  /** AC-7: 409 naming the case that already holds an expectation from this finding. */
  private async rejectIfTaken(store: EvalCaseStore, workspaceId: string, findingId: string): Promise<void> {
    const holder = await store.caseHoldingFinding(workspaceId, findingId);
    if (holder) {
      throw new ConflictError(`This finding is already in eval case "${holder.name}"`, {
        case_id: holder.id,
        case_name: holder.name,
      });
    }
  }

  private async requireCase(workspaceId: string, caseId: string): Promise<EvalCaseWithExpectations> {
    const row = await this.deps.cases.getCase(workspaceId, caseId);
    if (!row) throw new NotFoundError('Eval case not found');
    return row;
  }

  private async requireExpectation(workspaceId: string, expectationId: string) {
    const row = await this.deps.cases.getExpectation(workspaceId, expectationId);
    if (!row) throw new NotFoundError('Eval expectation not found');
    return row;
  }
}
