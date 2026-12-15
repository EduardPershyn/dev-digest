import type { FindingRecord, ReviewRecord } from '../_shared/records.js';

/**
 * SPEC-04 — multi-agent application ports. `MultiAgentService` depends on these; the Drizzle
 * implementation is `MultiAgentRepository` (./repository.ts). Every read is scoped to the
 * caller's workspace (NFR-4). Read-only: nothing here changes a stored row (AC-27).
 */

/** The parent `multi_agent_runs` row with the PR (and repository) it belongs to. */
export interface MultiAgentParent {
  id: string;
  prId: string;
  prNumber: number;
  prTitle: string;
  headSha: string | null;
  /** Null if the repository row is gone. */
  repoFullName: string | null;
  ranAt: Date;
}

/** One agent run of a batch (`agent_runs.batch_id` = the parent id), with its agent's name. */
export interface BatchAgentRun {
  runId: string;
  /** Null once the agent is deleted (ON DELETE SET NULL). */
  agentId: string | null;
  agentName: string | null;
  provider: string | null;
  model: string | null;
  status: string | null;
  error: string | null;
  durationMs: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  score: number | null;
}

/** The `kind: 'review'` review a run stored (the newest if several), with its findings. */
export interface RunReview {
  review: ReviewRecord;
  findings: FindingRecord[];
}

/** Mean duration / cost of an agent's `done` runs with its current model; null = no such value. */
export interface AgentEstimate {
  agentId: string;
  durationMs: number | null;
  costUsd: number | null;
}

export interface MultiAgentStore {
  /** The parent run by id in the workspace; undefined when unknown or another workspace's. */
  getParent(workspaceId: string, id: string): Promise<MultiAgentParent | undefined>;
  /** Every agent run of the parent, ordered by agent name, then run id. */
  agentRunsOfBatch(workspaceId: string, id: string): Promise<BatchAgentRun[]>;
  /** The newest `kind: 'review'` review of each given run, with its findings. */
  reviewsWithFindingsForRuns(workspaceId: string, runIds: string[]): Promise<RunReview[]>;
  /** One estimate per agent of the workspace. */
  estimates(workspaceId: string): Promise<AgentEstimate[]>;
}
