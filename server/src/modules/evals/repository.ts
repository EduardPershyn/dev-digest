import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type {
  AgentRow,
  EvalCaseRow,
  EvalExpectationRow,
  EvalRunResultRow,
  EvalRunRow,
  PrFileRow,
} from '../../db/rows.js';
import { ConflictError } from '../../platform/errors.js';
import type {
  EvalCaseStore,
  EvalCaseWithExpectations,
  EvalExpectationChanges,
  EvalRunCompletion,
  EvalRunStore,
  EvalRunWithAgent,
  EvalSourceReader,
  FindingSource,
  NewEvalCase,
  NewEvalExpectation,
  NewEvalRun,
  NewEvalRunResult,
} from './ports.js';

/**
 * SPEC-03 — evals data access. Owns `eval_cases`, `eval_expectations` and `eval_datasets`; reads
 * `findings`, `reviews`, `pull_requests`, `repos`, `pr_files` and `agents`. Every lookup is
 * filtered by `workspace_id` (expectations through their case), so another workspace's row reads
 * as missing (NFR-5). Rows are structurally the domain records (drift-guarded in db/rows.ts).
 */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}

export class EvalSourceRepository implements EvalSourceReader {
  constructor(private db: Db) {}

  async findingSource(workspaceId: string, findingId: string): Promise<FindingSource | undefined> {
    const [row] = await this.db
      .select({ finding: t.findings, review: t.reviews, pull: t.pullRequests, repo: t.repos })
      .from(t.findings)
      .innerJoin(t.reviews, eq(t.reviews.id, t.findings.reviewId))
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.reviews.prId))
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.findings.id, findingId), eq(t.reviews.workspaceId, workspaceId)));
    return row;
  }

  async getPrFiles(prId: string): Promise<PrFileRow[]> {
    return this.db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId));
  }

  async getAgent(workspaceId: string, agentId: string): Promise<AgentRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)));
    return row;
  }
}

export class EvalCaseRepository implements EvalCaseStore {
  constructor(private db: Db | Tx) {}

  atomically<T>(work: (store: EvalCaseStore) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work(new EvalCaseRepository(tx)));
  }

  async datasetVersion(agentId: string): Promise<number> {
    const [row] = await this.db
      .select({ version: t.evalDatasets.version })
      .from(t.evalDatasets)
      .where(eq(t.evalDatasets.agentId, agentId));
    return row?.version ?? 0;
  }

  async bumpDataset(workspaceId: string, agentId: string): Promise<number> {
    const [row] = await this.db
      .insert(t.evalDatasets)
      .values({ agentId, workspaceId, version: 1 })
      .onConflictDoUpdate({
        target: t.evalDatasets.agentId,
        set: { version: sql`${t.evalDatasets.version} + 1` },
      })
      .returning({ version: t.evalDatasets.version });
    return row!.version;
  }

  async findCaseForPr(
    workspaceId: string,
    agentId: string,
    prId: string,
    headSha: string,
  ): Promise<EvalCaseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(
        and(
          eq(t.evalCases.workspaceId, workspaceId),
          eq(t.evalCases.agentId, agentId),
          eq(t.evalCases.sourcePrId, prId),
          eq(t.evalCases.headSha, headSha),
        ),
      );
    return row;
  }

  async insertCaseIfAbsent(values: NewEvalCase): Promise<EvalCaseRow | undefined> {
    // ON CONFLICT DO NOTHING (any unique index): a concurrent insert of the same (agent, PR, head)
    // waits for the other transaction, then yields no row instead of aborting this one.
    const [row] = await this.db
      .insert(t.evalCases)
      .values({
        workspaceId: values.workspaceId,
        ownerKind: 'agent',
        ownerId: values.agentId,
        agentId: values.agentId,
        sourcePrId: values.sourcePrId,
        headSha: values.headSha,
        name: values.name,
        inputDiff: values.inputDiff,
        inputMeta: values.inputMeta,
        prDescription: values.prDescription,
      })
      .onConflictDoNothing()
      .returning();
    return row;
  }

  async caseHoldingFinding(
    workspaceId: string,
    findingId: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const [row] = await this.db
      .select({ id: t.evalCases.id, name: t.evalCases.name })
      .from(t.evalExpectations)
      .innerJoin(t.evalCases, eq(t.evalCases.id, t.evalExpectations.caseId))
      .where(
        and(
          eq(t.evalExpectations.sourceFindingId, findingId),
          eq(t.evalCases.workspaceId, workspaceId),
        ),
      );
    return row;
  }

  async insertExpectation(
    caseId: string,
    values: NewEvalExpectation,
  ): Promise<EvalExpectationRow | undefined> {
    const [row] = await this.db
      .insert(t.evalExpectations)
      .values({ caseId, ...values })
      .onConflictDoNothing({ target: t.evalExpectations.sourceFindingId })
      .returning();
    return row;
  }

  async listCases(workspaceId: string, agentId: string): Promise<EvalCaseWithExpectations[]> {
    const cases = await this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.agentId, agentId)))
      .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
    return this.withExpectations(cases);
  }

  async getCase(workspaceId: string, caseId: string): Promise<EvalCaseWithExpectations | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.id, caseId)));
    if (!row) return undefined;
    const [withExps] = await this.withExpectations([row]);
    return withExps;
  }

  async renameCase(workspaceId: string, caseId: string, name: string): Promise<void> {
    try {
      await this.db
        .update(t.evalCases)
        .set({ name, updatedAt: sql`now()` })
        .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.id, caseId)));
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError(`An eval case named "${name}" already exists for this agent`, {
          field: 'name',
        });
      }
      throw err;
    }
  }

  async deleteCase(workspaceId: string, caseId: string): Promise<void> {
    await this.db
      .delete(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.id, caseId)));
  }

  async getExpectation(
    workspaceId: string,
    expectationId: string,
  ): Promise<{ expectation: EvalExpectationRow; case: EvalCaseRow } | undefined> {
    const [row] = await this.db
      .select({ expectation: t.evalExpectations, case: t.evalCases })
      .from(t.evalExpectations)
      .innerJoin(t.evalCases, eq(t.evalCases.id, t.evalExpectations.caseId))
      .where(
        and(eq(t.evalExpectations.id, expectationId), eq(t.evalCases.workspaceId, workspaceId)),
      );
    return row;
  }

  async updateExpectation(
    expectationId: string,
    changes: EvalExpectationChanges,
  ): Promise<EvalExpectationRow> {
    const [row] = await this.db
      .update(t.evalExpectations)
      .set(changes)
      .where(eq(t.evalExpectations.id, expectationId))
      .returning();
    return row!;
  }

  async deleteExpectation(expectationId: string): Promise<void> {
    await this.db.delete(t.evalExpectations).where(eq(t.evalExpectations.id, expectationId));
  }

  private async withExpectations(cases: EvalCaseRow[]): Promise<EvalCaseWithExpectations[]> {
    if (cases.length === 0) return [];
    const exps = await this.db
      .select()
      .from(t.evalExpectations)
      .where(
        inArray(
          t.evalExpectations.caseId,
          cases.map((c) => c.id),
        ),
      )
      .orderBy(asc(t.evalExpectations.createdAt), asc(t.evalExpectations.id));
    const byCase = new Map<string, EvalExpectationRow[]>();
    for (const e of exps) {
      const list = byCase.get(e.caseId) ?? [];
      list.push(e);
      byCase.set(e.caseId, list);
    }
    return cases.map((c) => ({ case: c, expectations: byCase.get(c.id) ?? [] }));
  }
}

export class EvalRunRepository implements EvalRunStore {
  constructor(private db: Db) {}

  async insertRun(values: NewEvalRun): Promise<EvalRunRow> {
    try {
      const [row] = await this.db
        .insert(t.evalRuns)
        .values({ ...values, status: 'queued' })
        .returning();
      return row!;
    } catch (err) {
      // Partial unique index on (agent_id) WHERE status IN ('queued','running') — race-safe AC-18.
      if (isUniqueViolation(err)) {
        throw new ConflictError('This agent already has an eval run queued or running');
      }
      throw err;
    }
  }

  async loadForExecution(
    runId: string,
  ): Promise<Pick<EvalRunRow, 'id' | 'status' | 'config' | 'snapshot'> | undefined> {
    const [row] = await this.db
      .select({
        id: t.evalRuns.id,
        status: t.evalRuns.status,
        config: t.evalRuns.config,
        snapshot: t.evalRuns.snapshot,
      })
      .from(t.evalRuns)
      .where(eq(t.evalRuns.id, runId));
    return row;
  }

  async markRunning(runId: string): Promise<void> {
    await this.db
      .update(t.evalRuns)
      .set({ status: 'running', startedAt: sql`now()` })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'queued')));
  }

  async insertResult(runId: string, r: NewEvalRunResult): Promise<void> {
    await this.db.insert(t.evalRunResults).values({
      runId,
      caseId: r.case_id,
      caseName: r.case_name,
      status: r.status,
      error: r.error,
      kept: r.kept,
      dropped: r.dropped,
      metrics: r.metrics,
      passed: r.passed,
      costUsd: r.cost_usd,
      durationMs: r.duration_ms,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
    });
  }

  async completeRun(runId: string, c: EvalRunCompletion): Promise<void> {
    const m = c.metrics;
    await this.db
      .update(t.evalRuns)
      .set({
        status: c.status,
        error: c.error,
        recall: m?.recall ?? null,
        precision: m?.precision ?? null,
        groundingPassRate: m?.grounding_pass_rate ?? null,
        invalidCitations: m ? m.invalid_citations : null,
        casesPassed: m ? m.cases_passed : null,
        casesScored: m ? m.cases_scored : null,
        casesErrored: m ? m.cases_errored : null,
        costUsd: c.costUsd,
        durationMs: c.durationMs,
        finishedAt: sql`now()`,
      })
      // Only an active run completes: a run reaped meanwhile keeps its "interrupted" state.
      .where(and(eq(t.evalRuns.id, runId), inArray(t.evalRuns.status, ['queued', 'running'])));
  }

  async listRuns(workspaceId: string, agentId: string): Promise<EvalRunWithAgent[]> {
    return this.selectRuns()
      .where(and(eq(t.evalRuns.workspaceId, workspaceId), eq(t.evalRuns.agentId, agentId)))
      .orderBy(desc(t.evalRuns.createdAt), desc(t.evalRuns.id));
  }

  async getRun(workspaceId: string, runId: string): Promise<EvalRunWithAgent | undefined> {
    const [row] = await this.selectRuns().where(
      and(eq(t.evalRuns.workspaceId, workspaceId), eq(t.evalRuns.id, runId)),
    );
    return row;
  }

  async getResults(runId: string): Promise<EvalRunResultRow[]> {
    return this.db
      .select()
      .from(t.evalRunResults)
      .where(eq(t.evalRunResults.runId, runId))
      .orderBy(asc(t.evalRunResults.createdAt), asc(t.evalRunResults.id));
  }

  async recentRuns(workspaceId: string, limit: number): Promise<EvalRunWithAgent[]> {
    return this.selectRuns()
      .where(eq(t.evalRuns.workspaceId, workspaceId))
      .orderBy(desc(t.evalRuns.createdAt), desc(t.evalRuns.id))
      .limit(limit);
  }

  async reapStale(reason: string): Promise<number> {
    const rows = await this.db
      .update(t.evalRuns)
      .set({ status: 'failed', error: reason, finishedAt: sql`now()` })
      .where(inArray(t.evalRuns.status, ['queued', 'running']))
      .returning({ id: t.evalRuns.id });
    return rows.length;
  }

  private selectRuns() {
    return this.db
      .select({ run: t.evalRuns, agentName: t.agents.name })
      .from(t.evalRuns)
      .innerJoin(t.agents, eq(t.agents.id, t.evalRuns.agentId))
      .$dynamic();
  }
}
