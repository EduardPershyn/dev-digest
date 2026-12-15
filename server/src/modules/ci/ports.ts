import type { CiFailOn, CiRunStatus, CiTarget, GitHubClient } from '@devdigest/shared';
import type { AgentRecord, CiInstallationRecord, CiRunRecord, RepoRecord } from '../_shared/records.js';
import type { ArchiveEntry, CiMemoryRow } from './helpers.js';

/**
 * SPEC-04 — the ports the CI services depend on. Implemented by `repository.ts` (Drizzle),
 * `adapters/archive/ci-zip.ts`, `adapters/ci-runner/fs-bundle.ts` and the GitHub adapter.
 */

/** Persistence for Export to CI. Every read is workspace-scoped; a miss throws `NotFoundError`. */
export interface CiStore {
  getAgent(workspaceId: string, agentId: string): Promise<AgentRecord>;
  getRepo(workspaceId: string, repoId: string): Promise<RepoRecord>;
  /** The workspace's `memory` rows, oldest first (AC-7, R24). */
  memoryRows(workspaceId: string): Promise<CiMemoryRow[]>;
  /** Insert, or bump `updated_at` of, the (agent, repo, target) installation (AC-17, AC-19). */
  upsertInstallation(input: {
    agentId: string;
    repo: string;
    targetType: CiTarget;
  }): Promise<CiInstallationRecord>;

  /**
   * The workspace's installations (one agent's when `agentId` is given), each with its agent,
   * its latest stored run, and whether a later export to the same repository replaced it (RV-7).
   */
  listInstallations(workspaceId: string, agentId?: string): Promise<CiInstallationView[]>;
  /** Which of these GitHub run ids are already stored for the workspace (AC-28). */
  knownRunIds(workspaceId: string, githubRunIds: readonly number[]): Promise<Set<number>>;
  /** The imported PR's id, when the studio has `repo`#`number` (EC-10). */
  findPrId(workspaceId: string, repo: string, number: number): Promise<string | null>;
  /**
   * In one transaction: insert the `ci_runs` row unless its (workspace, github run id) exists,
   * and only then its `agent_runs` row with `source='ci'`. False when it was already stored
   * (AC-28, EC-14).
   */
  recordRun(run: NewCiRun): Promise<boolean>;
  /** Stored runs, newest first, with their agent's current name (null once deleted, EC-11). */
  listRuns(workspaceId: string, opts: { agentId?: string; limit: number }): Promise<CiRunView[]>;
}

export interface CiInstallationView {
  installation: CiInstallationRecord;
  agentName: string;
  agentModel: string;
  agentCiFailOn: CiFailOn;
  latestRun: { status: CiRunStatus; ranAt: Date | null } | null;
  superseded: boolean;
}

/** One ingested run, as written to `ci_runs` and `agent_runs`. Running runs are never stored. */
export interface NewCiRun {
  workspaceId: string;
  githubRunId: number;
  ciInstallationId: string;
  agentId: string;
  /** For `agent_runs.model` (CI always calls OpenRouter). */
  model: string;
  repo: string;
  prNumber: number | null;
  prId: string | null;
  ranAt: Date;
  status: Exclude<CiRunStatus, 'running'>;
  reason: string | null;
  /** `agent_runs.status`: `done` when a valid result artifact exists, else `failed`. */
  agentRunStatus: 'done' | 'failed';
  findingsCount: number | null;
  blockers: number | null;
  costUsd: number | null;
  durationMs: number | null;
  githubUrl: string | null;
  artifactAgent: string | null;
}

export interface CiRunView {
  run: CiRunRecord;
  agentName: string | null;
  /** From the linked `agent_runs` row. */
  prId: string | null;
}

/** A skill that reaches the agent's prompt, in link order (the skills repository). */
export interface CiSkillSource {
  enabledForAgent(workspaceId: string, agentId: string): Promise<{ name: string; body: string }[]>;
}

/** The GitHub calls Export to CI makes. */
export type CiGitHub = Pick<
  GitHubClient,
  'commitFiles' | 'openPullRequest' | 'findOpenPr' | 'listWorkflowRuns' | 'listArtifacts' | 'downloadArtifact'
>;

/** Resolved per call, so a missing token becomes a reason, not a crash at wiring time. */
export type CiGitHubResolver = () => Promise<CiGitHub>;

/** One file of the built agent-runner (`agent-runner/dist`), path relative to that folder. */
export interface RunnerFile {
  path: string;
  bytes: Uint8Array;
}

export interface RunnerBundleSource {
  /** Every file of the built runner, or null when it is not built (AC-4a). */
  read(): Promise<RunnerFile[] | null>;
}

/** In-memory ZIP access (NFR-3: never extracted to disk). */
export interface CiArchive {
  zip(files: readonly { path: string; bytes: Uint8Array }[]): Uint8Array;
  /** One entry's UTF-8 text, refused above `maxBytes` (declared or inflated size). */
  readEntry(zip: Uint8Array, name: string, maxBytes: number): ArchiveEntry;
}
