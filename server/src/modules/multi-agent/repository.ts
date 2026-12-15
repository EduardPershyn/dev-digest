import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { FindingRow, ReviewRow } from '../../db/rows.js';
import type {
  AgentEstimate,
  BatchAgentRun,
  MultiAgentParent,
  MultiAgentStore,
  RunReview,
} from './ports.js';

/**
 * SPEC-04 — multi-agent data access (read-only). Every query is filtered by `workspace_id`
 * (NFR-4) and parameterised by Drizzle; nothing here writes.
 */
export class MultiAgentRepository implements MultiAgentStore {
  constructor(private readonly db: Db) {}

  async getParent(workspaceId: string, id: string): Promise<MultiAgentParent | undefined> {
    const [row] = await this.db
      .select({
        id: t.multiAgentRuns.id,
        prId: t.multiAgentRuns.prId,
        ranAt: t.multiAgentRuns.ranAt,
        prNumber: t.pullRequests.number,
        prTitle: t.pullRequests.title,
        headSha: t.pullRequests.headSha,
        repoFullName: t.repos.fullName,
      })
      .from(t.multiAgentRuns)
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.multiAgentRuns.prId))
      .leftJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(and(eq(t.multiAgentRuns.id, id), eq(t.multiAgentRuns.workspaceId, workspaceId)))
      .limit(1);
    return row ? { ...row, repoFullName: row.repoFullName ?? null } : undefined;
  }

  async agentRunsOfBatch(workspaceId: string, id: string): Promise<BatchAgentRun[]> {
    // Joining the parent on (id = batch_id, pr_id) lets Postgres use agent_runs_pr_batch_idx.
    return this.db
      .select({
        runId: t.agentRuns.id,
        agentId: t.agentRuns.agentId,
        agentName: t.agents.name,
        provider: t.agentRuns.provider,
        model: t.agentRuns.model,
        status: t.agentRuns.status,
        error: t.agentRuns.error,
        durationMs: t.agentRuns.durationMs,
        tokensIn: t.agentRuns.tokensIn,
        tokensOut: t.agentRuns.tokensOut,
        costUsd: t.agentRuns.costUsd,
        score: t.agentRuns.score,
      })
      .from(t.agentRuns)
      .innerJoin(
        t.multiAgentRuns,
        and(eq(t.multiAgentRuns.id, t.agentRuns.batchId), eq(t.multiAgentRuns.prId, t.agentRuns.prId)),
      )
      .leftJoin(t.agents, eq(t.agents.id, t.agentRuns.agentId))
      .where(
        and(
          eq(t.multiAgentRuns.id, id),
          eq(t.multiAgentRuns.workspaceId, workspaceId),
          eq(t.agentRuns.workspaceId, workspaceId),
        ),
      )
      .orderBy(asc(t.agents.name), asc(t.agentRuns.id));
  }

  async reviewsWithFindingsForRuns(workspaceId: string, runIds: string[]): Promise<RunReview[]> {
    if (runIds.length === 0) return [];
    const reviews = await this.db
      .select()
      .from(t.reviews)
      .where(
        and(
          eq(t.reviews.workspaceId, workspaceId),
          eq(t.reviews.kind, 'review'),
          inArray(t.reviews.runId, runIds),
        ),
      )
      .orderBy(desc(t.reviews.createdAt), desc(t.reviews.id));

    // The newest review per run (as `reviewForRun` in the reviews module).
    const newest = new Map<string, ReviewRow>();
    for (const r of reviews) if (r.runId && !newest.has(r.runId)) newest.set(r.runId, r);
    const chosen = [...newest.values()];
    if (chosen.length === 0) return [];

    const findings = await this.db
      .select()
      .from(t.findings)
      .where(inArray(t.findings.reviewId, chosen.map((r) => r.id)))
      .orderBy(asc(t.findings.file), asc(t.findings.startLine), asc(t.findings.endLine), asc(t.findings.id));
    const byReview = new Map<string, FindingRow[]>();
    for (const f of findings) {
      const list = byReview.get(f.reviewId);
      if (list) list.push(f);
      else byReview.set(f.reviewId, [f]);
    }
    return chosen.map((review) => ({ review, findings: byReview.get(review.id) ?? [] }));
  }

  async estimates(workspaceId: string): Promise<AgentEstimate[]> {
    // SQL `avg` skips nulls: a run without a known cost still counts for the duration mean, and
    // an agent with no matching run gets null for both (AC-7, AC-8).
    return this.db
      .select({
        agentId: t.agents.id,
        durationMs: sql<number | null>`round(avg(${t.agentRuns.durationMs}))::int`,
        costUsd: sql<number | null>`avg(${t.agentRuns.costUsd})::float8`,
      })
      .from(t.agents)
      .leftJoin(
        t.agentRuns,
        and(
          eq(t.agentRuns.agentId, t.agents.id),
          eq(t.agentRuns.workspaceId, t.agents.workspaceId),
          eq(t.agentRuns.status, 'done'),
          eq(t.agentRuns.model, t.agents.model),
        ),
      )
      .where(eq(t.agents.workspaceId, workspaceId))
      .groupBy(t.agents.id)
      .orderBy(asc(t.agents.name), asc(t.agents.id));
  }
}
