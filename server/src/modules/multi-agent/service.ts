import { Verdict } from '@devdigest/shared';
import type { MultiAgentRun, MultiAgentRunAgent, RunEstimates } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { findingRowToDto } from '../reviews/helpers.js';
import { groupFindings, type GroupableItem } from './helpers.js';
import type { BatchAgentRun, MultiAgentStore } from './ports.js';

/** Ports the multi-agent reads need — wired in routes.ts. */
export interface MultiAgentServiceDeps {
  store: MultiAgentStore;
}

const RUN_STATUSES: ReadonlySet<string> = new Set(['running', 'done', 'failed', 'cancelled']);

/** A stored status outside the contract's set (none is written today) reads as `failed`, a final state. */
function runStatus(status: string | null): MultiAgentRunAgent['status'] {
  return status && RUN_STATUSES.has(status) ? (status as MultiAgentRunAgent['status']) : 'failed';
}

/**
 * SPEC-04 — the multi-agent run reads: the results page's one read by parent id (AC-18) and the
 * per-agent estimates (AC-7). Groups are computed on each read and never stored (S-4); nothing
 * here writes (AC-27).
 */
export class MultiAgentService {
  constructor(private readonly deps: MultiAgentServiceDeps) {}

  async getRun(workspaceId: string, id: string): Promise<MultiAgentRun> {
    const { store } = this.deps;
    const parent = await store.getParent(workspaceId, id);
    if (!parent) throw new NotFoundError('Multi-agent run not found');

    const runs = await store.agentRunsOfBatch(workspaceId, id);
    const reviews = await store.reviewsWithFindingsForRuns(
      workspaceId,
      runs.map((r) => r.runId),
    );
    const byRun = new Map(reviews.map((r) => [r.review.runId, r]));

    const agents = runs.map((run): MultiAgentRunAgent => {
      const stored = byRun.get(run.runId);
      const verdict = Verdict.safeParse(stored?.review.verdict);
      return {
        ...runFields(run),
        score: run.score ?? stored?.review.score ?? null,
        verdict: verdict.success ? verdict.data : null,
        summary: stored?.review.summary ?? null,
        findings: stored ? stored.findings.map(findingRowToDto) : [],
      };
    });

    const items: GroupableItem[] = agents.flatMap((a) =>
      a.findings.map((finding) => ({ finding, agentId: a.agent_id, runId: a.run_id })),
    );
    const groups = groupFindings(
      items,
      agents.map((a) => ({ agentId: a.agent_id, runId: a.run_id, status: a.status })),
    );

    return {
      id: parent.id,
      pr_id: parent.prId,
      pr_number: parent.prNumber,
      pr_title: parent.prTitle,
      repo_full_name: parent.repoFullName,
      head_sha: parent.headSha,
      ran_at: parent.ranAt.toISOString(),
      agents,
      groups,
    };
  }

  async estimates(workspaceId: string): Promise<RunEstimates> {
    const rows = await this.deps.store.estimates(workspaceId);
    return rows.map((r) => ({ agent_id: r.agentId, duration_ms: r.durationMs, cost_usd: r.costUsd }));
  }
}

function runFields(
  run: BatchAgentRun,
): Omit<MultiAgentRunAgent, 'score' | 'verdict' | 'summary' | 'findings'> {
  return {
    run_id: run.runId,
    agent_id: run.agentId,
    agent_name: run.agentName,
    provider: run.provider,
    model: run.model,
    status: runStatus(run.status),
    error: run.error,
    duration_ms: run.durationMs,
    tokens_in: run.tokensIn,
    tokens_out: run.tokensOut,
    cost_usd: run.costUsd,
  };
}
