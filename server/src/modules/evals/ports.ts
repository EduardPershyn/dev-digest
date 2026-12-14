import type { EvalCaseResult, EvalMetrics, EvalRunConfig, GitClient, LLMProvider } from '@devdigest/shared';
import type {
  AgentRecord,
  EvalCaseRecord,
  EvalExpectationRecord,
  EvalRunRecord,
  EvalRunResultRecord,
  FindingRecord,
  PrFileRecord,
  PullRecord,
  RepoRecord,
  ReviewRecord,
} from '../_shared/records.js';

/**
 * SPEC-03 — evals application ports. Wired in `routes.ts` from the container; the service never
 * sees Drizzle, an SDK or another module's internals. Every read and write is workspace-scoped:
 * a row of another workspace is reported as missing (NFR-5).
 */

/** A finding with what turning it into a case needs: its review, PR, repo and agent. */
export interface FindingSource {
  finding: FindingRecord;
  review: ReviewRecord;
  pull: PullRecord;
  repo: RepoRecord;
}

/** Read side of the source data (findings → reviews → PR → repo, `pr_files`). */
export interface EvalSourceReader {
  findingSource(workspaceId: string, findingId: string): Promise<FindingSource | undefined>;
  getPrFiles(prId: string): Promise<PrFileRecord[]>;
  getAgent(workspaceId: string, agentId: string): Promise<AgentRecord | undefined>;
}

export interface NewEvalCase {
  workspaceId: string;
  agentId: string;
  sourcePrId: string | null;
  headSha: string | null;
  name: string;
  inputDiff: string;
  inputMeta: { repo_full_name: string; pr_number: number; source: 'finding' | 'seed' } | null;
  prDescription: string | null;
}

export interface NewEvalExpectation {
  kind: EvalExpectationRecord['kind'];
  status: EvalExpectationRecord['status'];
  file: string;
  startLine: number;
  endLine: number;
  title: string;
  severity: EvalExpectationRecord['severity'];
  findingKind: string;
  source: EvalExpectationRecord['source'];
  sourceFindingId: string | null;
}

export type EvalExpectationChanges = Partial<
  Pick<EvalExpectationRecord, 'kind' | 'status' | 'file' | 'startLine' | 'endLine' | 'title'>
>;

export interface EvalCaseWithExpectations {
  case: EvalCaseRecord;
  expectations: EvalExpectationRecord[];
}

/** `eval_cases`, `eval_expectations` and `eval_datasets`. */
export interface EvalCaseStore {
  /** Run `work` in one transaction; every write of one use case goes through it (AC-11). */
  atomically<T>(work: (store: EvalCaseStore) => Promise<T>): Promise<T>;

  datasetVersion(agentId: string): Promise<number>;
  /** `INSERT … ON CONFLICT DO UPDATE SET version = version + 1`; returns the new version. */
  bumpDataset(workspaceId: string, agentId: string): Promise<number>;

  /** The agent's case for this PR at this head commit (AC-4). */
  findCaseForPr(
    workspaceId: string,
    agentId: string,
    prId: string,
    headSha: string,
  ): Promise<EvalCaseRecord | undefined>;
  /** Insert a case unless one with its (agent, PR, head) or (agent, name) exists; `undefined` then. */
  insertCaseIfAbsent(values: NewEvalCase): Promise<EvalCaseRecord | undefined>;
  /** The case holding an expectation made from this finding (AC-7). */
  caseHoldingFinding(
    workspaceId: string,
    findingId: string,
  ): Promise<{ id: string; name: string } | undefined>;
  /** `undefined` when the source finding already has an expectation (unique index, AC-7). */
  insertExpectation(caseId: string, values: NewEvalExpectation): Promise<EvalExpectationRecord | undefined>;

  listCases(workspaceId: string, agentId: string): Promise<EvalCaseWithExpectations[]>;
  getCase(workspaceId: string, caseId: string): Promise<EvalCaseWithExpectations | undefined>;
  /** Throws `ConflictError` when another case of the agent has the name (AC-12). */
  renameCase(workspaceId: string, caseId: string, name: string): Promise<void>;
  deleteCase(workspaceId: string, caseId: string): Promise<void>;

  getExpectation(
    workspaceId: string,
    expectationId: string,
  ): Promise<{ expectation: EvalExpectationRecord; case: EvalCaseRecord } | undefined>;
  updateExpectation(expectationId: string, changes: EvalExpectationChanges): Promise<EvalExpectationRecord>;
  deleteExpectation(expectationId: string): Promise<void>;
}

/** The PR diff source (`git diff base...head`, with the `pr_files` fallback of `loadDiff`). */
export type EvalGit = Pick<GitClient, 'diff'>;

// ---------------------------------------------------------------- runs

/** The agent's enabled skills in link order, bodies resolved (the skills repository). */
export interface EvalSkillResolver {
  enabledForAgent(workspaceId: string, agentId: string): Promise<EvalRunConfig['skills']>;
}

export interface NewEvalRun {
  workspaceId: string;
  agentId: string;
  provider: string;
  model: string;
  agentVersion: number;
  config: EvalRunConfig;
  datasetVersion: number;
  snapshot: unknown;
  snapshotHash: string;
  caseCount: number;
}

/** One case result as the executor stores it. */
export type NewEvalRunResult = EvalCaseResult & { tokens_in: number | null; tokens_out: number | null };

export interface EvalRunCompletion {
  status: 'done' | 'failed';
  error: string | null;
  metrics: EvalMetrics | null;
  costUsd: number | null;
  durationMs: number;
}

/** An eval run with its agent's name (for the history and the dashboard). */
export interface EvalRunWithAgent {
  run: EvalRunRecord;
  agentName: string;
}

/**
 * What the background executor may do with a run. There is deliberately NO method that reads
 * `eval_cases` / `eval_expectations`: the executor sees only the run's own snapshot (AC-16).
 */
export interface EvalRunExecutionStore {
  /** The run's status, configuration and snapshot; `undefined` when it is gone. */
  loadForExecution(
    runId: string,
  ): Promise<Pick<EvalRunRecord, 'id' | 'status' | 'config' | 'snapshot'> | undefined>;
  markRunning(runId: string): Promise<void>;
  insertResult(runId: string, result: NewEvalRunResult): Promise<void>;
  completeRun(runId: string, completion: EvalRunCompletion): Promise<void>;
}

/** `eval_runs` and `eval_run_results`. */
export interface EvalRunStore extends EvalRunExecutionStore {
  /** Throws `ConflictError` when the agent already has a queued or running run (AC-18). */
  insertRun(values: NewEvalRun): Promise<EvalRunRecord>;
  listRuns(workspaceId: string, agentId: string): Promise<EvalRunWithAgent[]>;
  getRun(workspaceId: string, runId: string): Promise<EvalRunWithAgent | undefined>;
  getResults(runId: string): Promise<EvalRunResultRecord[]>;
  recentRuns(workspaceId: string, limit: number): Promise<EvalRunWithAgent[]>;
  /** EC-14: mark every queued / running run `failed` with "interrupted"; returns the count. */
  reapStale(reason: string): Promise<number>;
}

/** Starts a queued run in the background (`EvalRunExecutor`). */
export interface EvalRunner {
  execute(runId: string): Promise<void>;
}

/** Provider resolution by id (`container.llm`); throws `ConfigError` without a key (AC-21). */
export type EvalLlmResolver = (provider: EvalRunConfig['provider']) => Promise<LLMProvider>;
