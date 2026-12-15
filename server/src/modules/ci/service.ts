import type {
  AgentCi,
  CiExport,
  CiExportInput,
  CiFile,
  CiInstallation,
  CiRun,
  CiRunList,
  CiRunStatus,
  RepoRef,
  WorkflowArtifactMeta,
  WorkflowRunMeta,
} from '@devdigest/shared';
import { AppError, ConfigError, ValidationError } from '../../platform/errors.js';
import type { CiInstallationRecord, RepoRecord } from '../_shared/records.js';
import {
  ARTIFACT_NAME,
  CI_BRANCH,
  DEVDIGEST_DIR,
  JOB_NAME,
  MAX_ARTIFACT_ZIP_BYTES,
  MAX_RESULT_JSON_BYTES,
  MAX_RUNS_PER_REFRESH,
  MEMORY_PATH,
  PR_BODY,
  PR_TITLE,
  RUNNER_BUILD_HINT,
  RESULT_FILE,
  RUNNER_DIR,
  WORKFLOW_FILE,
  WORKFLOW_PATH,
} from './constants.js';
import {
  agentMismatch,
  artifactBlockers,
  buildManifest,
  buildMemoryJsonl,
  bundleHash,
  deriveCiStatus,
  isGithubUrl,
  providerWarnings,
  readResult,
  replaceWarnings,
  slugify,
  uniqueSlugs,
  type ResultRead,
} from './helpers.js';
import { generateWorkflow, validateWorkflow } from './workflow.js';
import type {
  CiArchive,
  CiGitHub,
  CiGitHubResolver,
  CiInstallationView,
  CiRunView,
  CiSkillSource,
  CiStore,
  RunnerBundleSource,
  RunnerFile,
} from './ports.js';

/**
 * SPEC-04 — Export to CI use cases.
 *
 * `CiExportService.export` builds the bundle (manifest, skills, memory, workflow, built runner)
 * and then, by action: returns it (`preview`, no write), returns it as a ZIP and records the
 * installation (`zip`), or commits it to `devdigest/ci`, opens or reuses the PR and records the
 * installation (`open_pr`). Only the workflow text comes from the client, and it is checked
 * (AC-13) before anything is written; every other file is rebuilt here.
 */

export interface CiExportServiceDeps {
  store: CiStore;
  skills: CiSkillSource;
  github: CiGitHubResolver;
  runner: RunnerBundleSource;
  archive: CiArchive;
}

/** A bundle file with the bytes that are committed / zipped (`CiFile` hides the runner's). */
interface BundleFile {
  file: CiFile;
  bytes: Uint8Array;
}

interface Bundle {
  files: BundleFile[];
  hash: string;
  warnings: string[];
}

const utf8 = new TextEncoder();
const utf8Decode = new TextDecoder();

function textFile(path: string, contents: string, editable = false): BundleFile {
  const bytes = utf8.encode(contents);
  return { file: { path, contents, editable, size_bytes: bytes.length }, bytes };
}

/** `index.js` first, then the rest of the runner in name order (AC-4). */
function runnerOrder(a: RunnerFile, b: RunnerFile): number {
  if (a.path === 'index.js') return -1;
  if (b.path === 'index.js') return 1;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function repoRef(repo: RepoRecord): RepoRef {
  return { owner: repo.owner, name: repo.name };
}

export function toCiInstallation(r: CiInstallationRecord): CiInstallation {
  return {
    id: r.id,
    agent_id: r.agentId,
    repo: r.repo,
    target_type: r.targetType,
    installed_at: r.installedAt.toISOString(),
  };
}

/** The HTTP status an Octokit / adapter error carries, if any. */
function httpStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown })?.status;
  return typeof status === 'number' ? status : undefined;
}

/** AC-21: a failed GitHub step as a reason the Install step can show. No installation is recorded. */
export function githubFailure(err: unknown, repo: string): AppError {
  if (err instanceof ConfigError) {
    return new AppError(
      'github_token_missing',
      'No GitHub token is configured. Add one in Settings, or use Download ZIP.',
      422,
      { reason: 'github token missing' },
    );
  }
  const status = httpStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  let reason: string;
  if ((status === 403 || status === 404) && /workflow/i.test(message)) {
    reason = 'the token needs the `workflow` scope (classic) or Workflows: write (fine-grained)';
  } else if (status === 401) {
    reason = 'GitHub rejected the token (401)';
  } else if (status === 403 || status === 404) {
    reason = `the token lacks write access to ${repo} (GitHub ${status})`;
  } else {
    reason = `GitHub failed${status ? ` (${status})` : ''}: ${message}`;
  }
  return new AppError('github_error', `Could not open the PR: ${reason}`, 502, { reason, status: status ?? null });
}

export class CiExportService {
  constructor(private deps: CiExportServiceDeps) {}

  async export(workspaceId: string, agentId: string, input: CiExportInput): Promise<CiExport> {
    const agent = await this.deps.store.getAgent(workspaceId, agentId);
    const repo = await this.deps.store.getRepo(workspaceId, input.repo_id);

    if (input.target !== 'gha') {
      throw new AppError('coming_soon', `Export to ${input.target} is coming soon; only GitHub Actions is available.`, 422, {
        target: input.target,
      });
    }

    const runner = await this.deps.runner.read();
    if (!runner) {
      throw new AppError(
        'ci_runner_missing',
        `The CI runner is not built. Build it with: ${RUNNER_BUILD_HINT}`,
        503,
        { hint: RUNNER_BUILD_HINT },
      );
    }

    const bundle = await this.buildBundle(workspaceId, agentId, agent, input, runner);
    // EC-6: warn when this export replaces another agent's active workflow on the repository.
    const others = (await this.deps.store.listInstallations(workspaceId))
      .filter(
        (v) =>
          v.installation.repo === repo.fullName &&
          v.installation.targetType === 'gha' &&
          v.installation.agentId !== agentId &&
          !v.superseded,
      )
      .map((v) => v.agentName);
    bundle.warnings.push(...replaceWarnings(repo.fullName, others));

    if (input.action === 'preview') {
      return {
        installation: null,
        files: bundle.files.map((f) => f.file),
        bundle_hash: bundle.hash,
        job_name: JOB_NAME,
        pr_url: null,
        zip_base64: null,
        warnings: bundle.warnings,
      };
    }

    // ---- install (open_pr | zip): check the reviewed workflow before any write (AC-13).
    if (input.workflow === undefined) {
      throw new ValidationError('The reviewed workflow is required to install.', { field: 'workflow' });
    }
    const check = validateWorkflow(input.workflow);
    if (!check.ok) throw new ValidationError(check.message, { rule: check.rule });
    if (input.bundle_hash !== bundle.hash) {
      throw new AppError('preview_stale', 'The agent changed since the preview. Preview again.', 409);
    }

    const files = bundle.files.map((f) =>
      f.file.path === WORKFLOW_PATH ? textFile(WORKFLOW_PATH, input.workflow!, true) : f,
    );
    const result = {
      files: files.map((f) => f.file),
      bundle_hash: bundle.hash,
      job_name: JOB_NAME,
      warnings: bundle.warnings,
    };

    if (input.action === 'zip') {
      const zip = this.deps.archive.zip(files.map((f) => ({ path: f.file.path, bytes: f.bytes })));
      const installation = await this.deps.store.upsertInstallation({
        agentId,
        repo: repo.fullName,
        targetType: 'gha',
      });
      return {
        ...result,
        installation: toCiInstallation(installation),
        pr_url: null,
        zip_base64: Buffer.from(zip).toString('base64'),
      };
    }

    const prUrl = await this.openPr(repo, files);
    const installation = await this.deps.store.upsertInstallation({
      agentId,
      repo: repo.fullName,
      targetType: 'gha',
    });
    return { ...result, installation: toCiInstallation(installation), pr_url: prUrl, zip_base64: null };
  }

  /** Commit to `devdigest/ci` (from the default branch), then reuse its open PR or open one (AC-17, AC-20). */
  private async openPr(repo: RepoRecord, files: BundleFile[]): Promise<string> {
    let gh: CiGitHub;
    try {
      gh = await this.deps.github();
      const ref = repoRef(repo);
      await gh.commitFiles(ref, {
        branch: CI_BRANCH,
        base: repo.defaultBranch,
        message: PR_TITLE,
        files: files.map((f) => ({ path: f.file.path, contents: f.file.contents ?? utf8Decode.decode(f.bytes) })),
      });
      const existing = await gh.findOpenPr(ref, CI_BRANCH);
      if (existing) return existing.url;
      const opened = await gh.openPullRequest(ref, {
        title: PR_TITLE,
        head: CI_BRANCH,
        base: repo.defaultBranch,
        body: PR_BODY,
      });
      return opened.url;
    } catch (err) {
      throw githubFailure(err, repo.fullName);
    }
  }

  /** The bundle in AC-4 order: manifest, skills, memory, workflow, then the built runner. */
  private async buildBundle(
    workspaceId: string,
    agentId: string,
    agent: Awaited<ReturnType<CiStore['getAgent']>>,
    input: CiExportInput,
    runner: RunnerFile[],
  ): Promise<Bundle> {
    const [skills, memory] = await Promise.all([
      this.deps.skills.enabledForAgent(workspaceId, agentId),
      this.deps.store.memoryRows(workspaceId),
    ]);
    const skillSlugs = uniqueSlugs(
      skills.map((s) => s.name),
      'skill',
    );
    const files: BundleFile[] = [
      textFile(`${DEVDIGEST_DIR}/agents/${slugify(agent.name, 'agent')}.yaml`, buildManifest(agent, skillSlugs)),
      ...skills.map((s, i) => textFile(`${DEVDIGEST_DIR}/skills/${skillSlugs[i]}.md`, s.body)),
      textFile(MEMORY_PATH, buildMemoryJsonl(memory)),
      textFile(WORKFLOW_PATH, generateWorkflow({ triggers: input.triggers, post_as: input.post_as }), true),
      ...[...runner].sort(runnerOrder).map((r) => ({
        file: { path: `${RUNNER_DIR}/${r.path}`, contents: null, editable: false, size_bytes: r.bytes.length },
        bytes: r.bytes,
      })),
    ];
    return {
      files,
      hash: bundleHash(files.map((f) => f.file)),
      warnings: providerWarnings(agent),
    };
  }
}

// ================================================================ ingest (AC-26 – AC-32)

export interface CiIngestServiceDeps {
  store: CiStore;
  github: CiGitHubResolver;
  archive: CiArchive;
}

/** Runs listed per installation and returned per list (NFR-2; `GET /ci/runs?limit` ≤ 100). */
export const DEFAULT_RUNS_LIMIT = 50;

/** `owner/name` → RepoRef (installations store the full name). */
function parseRepo(fullName: string): RepoRef {
  const i = fullName.indexOf('/');
  return { owner: fullName.slice(0, i), name: fullName.slice(i + 1) };
}

/** AC-32: why GitHub could not be read, shown in the `degraded` banner. */
export function degradedReason(err: unknown, repo: string): string {
  if (err instanceof ConfigError) return 'GitHub token is not configured; showing stored runs only.';
  const status = httpStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  return `GitHub could not be read for ${repo}${status ? ` (${status})` : ''}: ${message}`;
}

export function toCiRun(v: CiRunView): CiRun {
  const r = v.run;
  return {
    id: r.id,
    github_run_id: r.githubRunId,
    ci_installation_id: r.ciInstallationId,
    agent_id: r.agentId,
    agent_name: v.agentName,
    repo: r.repo,
    pr_number: r.prNumber,
    pr_id: v.prId,
    status: (r.status ?? 'failed') as CiRunStatus,
    reason: r.reason,
    findings_count: r.findingsCount,
    blockers: r.blockers,
    cost_usd: r.costUsd,
    duration_ms: r.durationMs,
    github_url: isGithubUrl(r.githubUrl) ? r.githubUrl : null,
    artifact_agent: r.artifactAgent,
    agent_mismatch:
      r.artifactAgent !== null && v.agentName !== null && agentMismatch({ agent: r.artifactAgent }, v.agentName),
    ran_at: r.ranAt ? r.ranAt.toISOString() : null,
  };
}

/** Elapsed ms between the run's start and its last update, when both parse. */
function runDuration(run: WorkflowRunMeta): number | null {
  if (!run.run_started_at) return null;
  const ms = Date.parse(run.updated_at) - Date.parse(run.run_started_at);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/**
 * Pull-based ingest (R22): on refresh, list each active installation's completed runs of
 * `devdigest-review.yml`, and for each run not stored yet read its `devdigest-result` artifact
 * (size-capped, in memory) and record one `ci_runs` + one `agent_runs` row. A GitHub failure on
 * one installation sets `degraded` and the others continue (AC-32).
 */
export class CiIngestService {
  constructor(private deps: CiIngestServiceDeps) {}

  /** `GET /ci/runs`: refresh every installation, then the stored runs (AC-26, AC-27). */
  async listRuns(workspaceId: string, limit = DEFAULT_RUNS_LIMIT): Promise<CiRunList> {
    const { degraded } = await this.refresh(workspaceId);
    const runs = await this.deps.store.listRuns(workspaceId, { limit });
    return { runs: runs.map(toCiRun), degraded };
  }

  /** `GET /agents/:id/ci`: the agent's installations and runs after a refresh (AC-22, AC-23). */
  async agentCi(workspaceId: string, agentId: string): Promise<AgentCi> {
    await this.deps.store.getAgent(workspaceId, agentId); // 404 for another workspace's agent
    const { degraded } = await this.refresh(workspaceId, agentId);
    const [installations, runs] = await Promise.all([
      this.deps.store.listInstallations(workspaceId, agentId),
      this.deps.store.listRuns(workspaceId, { agentId, limit: DEFAULT_RUNS_LIMIT }),
    ]);
    return {
      active_repos: installations.filter((i) => !i.superseded).length,
      installations: installations.map((v) => ({
        ...toCiInstallation(v.installation),
        latest_run: v.latestRun
          ? { status: v.latestRun.status, ran_at: v.latestRun.ranAt ? v.latestRun.ranAt.toISOString() : null }
          : null,
        superseded: v.superseded,
      })),
      runs: runs.map(toCiRun),
      degraded,
    };
  }

  /** Ingest new completed runs of the active GitHub Actions installations. */
  async refresh(workspaceId: string, agentId?: string): Promise<{ degraded: string | null }> {
    const active = (await this.deps.store.listInstallations(workspaceId, agentId)).filter(
      (i) => !i.superseded && i.installation.targetType === 'gha',
    );
    if (active.length === 0) return { degraded: null };

    let gh: CiGitHub;
    try {
      gh = await this.deps.github();
    } catch (err) {
      return { degraded: degradedReason(err, active[0]!.installation.repo) };
    }

    let degraded: string | null = null;
    for (const view of active) {
      try {
        await this.ingestInstallation(workspaceId, gh, view);
      } catch (err) {
        degraded ??= degradedReason(err, view.installation.repo);
      }
    }
    return { degraded };
  }

  private async ingestInstallation(workspaceId: string, gh: CiGitHub, view: CiInstallationView): Promise<void> {
    const repo = parseRepo(view.installation.repo);
    let runs: WorkflowRunMeta[];
    try {
      runs = await gh.listWorkflowRuns(repo, WORKFLOW_FILE, { status: 'completed', perPage: MAX_RUNS_PER_REFRESH });
    } catch (err) {
      if (httpStatus(err) === 404) return; // the workflow is not on the default branch yet
      throw err;
    }
    // Only completed runs are stored (RV-4), at most one page per refresh (NFR-2).
    const completed = runs.filter((r) => r.conclusion !== null).slice(0, MAX_RUNS_PER_REFRESH);
    const known = await this.deps.store.knownRunIds(
      workspaceId,
      completed.map((r) => r.id),
    );
    const fresh = completed.filter((r) => !known.has(r.id));
    if (fresh.length === 0) return;

    const artifacts = new Map<number, WorkflowArtifactMeta>();
    for (const a of await gh.listArtifacts(repo, ARTIFACT_NAME)) {
      if (a.run_id !== null && !artifacts.has(a.run_id)) artifacts.set(a.run_id, a);
    }

    let firstError: unknown;
    for (const run of fresh) {
      try {
        const result = await this.readArtifact(gh, repo, artifacts.get(run.id));
        await this.record(workspaceId, view, run, result);
      } catch (err) {
        // A failed download is not recorded, so the next refresh retries it; other runs go on.
        firstError ??= err;
      }
    }
    if (firstError !== undefined) throw firstError;
  }

  /** The run's result: checked by size before download, read in memory, schema-validated (AC-30). */
  private async readArtifact(gh: CiGitHub, repo: RepoRef, artifact: WorkflowArtifactMeta | undefined): Promise<ResultRead> {
    if (!artifact) return { status: 'missing' };
    if (artifact.expired) return { status: 'expired' };
    if (artifact.size_in_bytes > MAX_ARTIFACT_ZIP_BYTES) return { status: 'too_large' };
    const zip = await gh.downloadArtifact(repo, artifact.id);
    if (zip.length > MAX_ARTIFACT_ZIP_BYTES) return { status: 'too_large' };
    try {
      return readResult(this.deps.archive.readEntry(zip, RESULT_FILE, MAX_RESULT_JSON_BYTES));
    } catch {
      return { status: 'invalid' }; // not a ZIP, or a corrupt one
    }
  }

  private async record(
    workspaceId: string,
    view: CiInstallationView,
    run: WorkflowRunMeta,
    result: ResultRead,
  ): Promise<void> {
    const derived = deriveCiStatus(run.conclusion, result);
    if (derived.status === 'running') return; // never stored (RV-4)
    const artifact = result.status === 'ok' ? result.artifact : null;
    const prNumber = run.pull_requests[0]?.number ?? artifact?.pr_number ?? null;
    const ranAt = new Date(run.run_started_at ?? run.updated_at);
    await this.deps.store.recordRun({
      workspaceId,
      githubRunId: run.id,
      ciInstallationId: view.installation.id,
      agentId: view.installation.agentId,
      model: view.agentModel,
      repo: view.installation.repo,
      prNumber,
      prId: prNumber !== null ? await this.deps.store.findPrId(workspaceId, view.installation.repo, prNumber) : null,
      ranAt: Number.isNaN(ranAt.getTime()) ? new Date(0) : ranAt,
      status: derived.status,
      reason: derived.reason,
      agentRunStatus: artifact ? 'done' : 'failed',
      findingsCount: artifact?.findings_count ?? null,
      blockers: artifact ? artifactBlockers(artifact, view.agentCiFailOn) : null,
      costUsd: artifact?.cost_usd ?? null,
      durationMs: artifact?.duration_ms ?? runDuration(run),
      githubUrl: isGithubUrl(run.html_url) ? run.html_url : null,
      artifactAgent: artifact?.agent ?? null,
    });
  }
}
