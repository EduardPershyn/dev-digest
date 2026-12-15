import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { CiRunStatus, type CiTarget } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { NotFoundError } from '../../platform/errors.js';
import type { AgentRecord, CiInstallationRecord, RepoRecord } from '../_shared/records.js';
import type { CiMemoryRow } from './helpers.js';
import type { CiInstallationView, CiRunView, CiStore, NewCiRun } from './ports.js';

/**
 * SPEC-04 — Export to CI data access. Owns `ci_installations` and `ci_runs`; reads `agents`,
 * `repos` and `memory`. Every lookup is filtered by `workspace_id`, so another workspace's row
 * reads as missing. Rows are structurally the domain records (drift-guarded in db/rows.ts).
 */
export class CiRepository implements CiStore {
  constructor(private db: Db) {}

  async getAgent(workspaceId: string, agentId: string): Promise<AgentRecord> {
    const [row] = await this.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)));
    if (!row) throw new NotFoundError('Agent not found');
    return row;
  }

  async getRepo(workspaceId: string, repoId: string): Promise<RepoRecord> {
    const [row] = await this.db
      .select()
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    if (!row) throw new NotFoundError('Repository not found');
    return row;
  }

  async memoryRows(workspaceId: string): Promise<CiMemoryRow[]> {
    return this.db
      .select({
        id: t.memory.id,
        scope: t.memory.scope,
        kind: t.memory.kind,
        content: t.memory.content,
        createdAt: t.memory.createdAt,
      })
      .from(t.memory)
      .where(eq(t.memory.workspaceId, workspaceId))
      .orderBy(asc(t.memory.createdAt), asc(t.memory.id));
  }

  async upsertInstallation(input: {
    agentId: string;
    repo: string;
    targetType: CiTarget;
  }): Promise<CiInstallationRecord> {
    const [row] = await this.db
      .insert(t.ciInstallations)
      .values({ agentId: input.agentId, repo: input.repo, targetType: input.targetType })
      .onConflictDoUpdate({
        target: [t.ciInstallations.agentId, t.ciInstallations.repo, t.ciInstallations.targetType],
        set: { updatedAt: sql`now()` },
      })
      .returning();
    return row!;
  }

  async listInstallations(workspaceId: string, agentId?: string): Promise<CiInstallationView[]> {
    // Another (agent's) installation of the same repo + target in this workspace, exported later.
    const later = sql`exists (
      select 1 from ${t.ciInstallations} i2
      join ${t.agents} a2 on a2.id = i2.agent_id
      where a2.workspace_id = ${t.agents.workspaceId}
        and i2.repo = ${t.ciInstallations.repo}
        and i2.target_type = ${t.ciInstallations.targetType}
        and (i2.updated_at > ${t.ciInstallations.updatedAt}
          or (i2.updated_at = ${t.ciInstallations.updatedAt} and i2.id > ${t.ciInstallations.id}))
    )`;
    const rows = await this.db
      .select({
        installation: t.ciInstallations,
        agentName: t.agents.name,
        agentModel: t.agents.model,
        agentCiFailOn: t.agents.ciFailOn,
        superseded: sql<boolean>`${later}`,
      })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(
        and(
          eq(t.agents.workspaceId, workspaceId),
          agentId ? eq(t.ciInstallations.agentId, agentId) : undefined,
        ),
      )
      .orderBy(desc(t.ciInstallations.updatedAt), asc(t.ciInstallations.id));
    if (rows.length === 0) return [];

    const latest = await this.db
      .selectDistinctOn([t.ciRuns.ciInstallationId], {
        installationId: t.ciRuns.ciInstallationId,
        status: t.ciRuns.status,
        ranAt: t.ciRuns.ranAt,
      })
      .from(t.ciRuns)
      .where(
        and(
          eq(t.ciRuns.workspaceId, workspaceId),
          inArray(
            t.ciRuns.ciInstallationId,
            rows.map((r) => r.installation.id),
          ),
        ),
      )
      .orderBy(t.ciRuns.ciInstallationId, sql`${t.ciRuns.ranAt} desc nulls last`, desc(t.ciRuns.githubRunId));
    const byInstallation = new Map(latest.map((l) => [l.installationId, l]));

    return rows.map((r) => {
      const run = byInstallation.get(r.installation.id);
      const status = CiRunStatus.safeParse(run?.status);
      return {
        installation: r.installation,
        agentName: r.agentName,
        agentModel: r.agentModel,
        agentCiFailOn: r.agentCiFailOn,
        latestRun: run && status.success ? { status: status.data, ranAt: run.ranAt } : null,
        superseded: Boolean(r.superseded),
      };
    });
  }

  async knownRunIds(workspaceId: string, githubRunIds: readonly number[]): Promise<Set<number>> {
    if (githubRunIds.length === 0) return new Set();
    const rows = await this.db
      .select({ id: t.ciRuns.githubRunId })
      .from(t.ciRuns)
      .where(and(eq(t.ciRuns.workspaceId, workspaceId), inArray(t.ciRuns.githubRunId, [...githubRunIds])));
    return new Set(rows.map((r) => r.id));
  }

  async findPrId(workspaceId: string, repo: string, number: number): Promise<string | null> {
    const [row] = await this.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(
        and(
          eq(t.repos.workspaceId, workspaceId),
          eq(t.repos.fullName, repo),
          eq(t.pullRequests.number, number),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  async recordRun(run: NewCiRun): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(t.ciRuns)
        .values({
          workspaceId: run.workspaceId,
          githubRunId: run.githubRunId,
          ciInstallationId: run.ciInstallationId,
          agentId: run.agentId,
          repo: run.repo,
          prNumber: run.prNumber,
          ranAt: run.ranAt,
          status: run.status,
          reason: run.reason,
          findingsCount: run.findingsCount,
          blockers: run.blockers,
          costUsd: run.costUsd,
          durationMs: run.durationMs,
          githubUrl: run.githubUrl,
          artifactAgent: run.artifactAgent,
          source: 'gha',
        })
        .onConflictDoNothing({ target: [t.ciRuns.workspaceId, t.ciRuns.githubRunId] })
        .returning({ id: t.ciRuns.id });
      if (!inserted) return false;
      const [agentRun] = await tx
        .insert(t.agentRuns)
        .values({
          workspaceId: run.workspaceId,
          agentId: run.agentId,
          prId: run.prId,
          ranAt: run.ranAt,
          provider: 'openrouter',
          model: run.model,
          durationMs: run.durationMs,
          status: run.agentRunStatus,
          error: run.reason,
          source: 'ci',
          findingsCount: run.findingsCount,
          blockers: run.blockers,
          costUsd: run.costUsd,
        })
        .returning({ id: t.agentRuns.id });
      await tx.update(t.ciRuns).set({ agentRunId: agentRun!.id }).where(eq(t.ciRuns.id, inserted.id));
      return true;
    });
  }

  async listRuns(workspaceId: string, opts: { agentId?: string; limit: number }): Promise<CiRunView[]> {
    return this.db
      .select({ run: t.ciRuns, agentName: t.agents.name, prId: t.agentRuns.prId })
      .from(t.ciRuns)
      .leftJoin(t.agents, eq(t.agents.id, t.ciRuns.agentId))
      .leftJoin(t.agentRuns, eq(t.agentRuns.id, t.ciRuns.agentRunId))
      .where(
        and(
          eq(t.ciRuns.workspaceId, workspaceId),
          opts.agentId ? eq(t.ciRuns.agentId, opts.agentId) : undefined,
        ),
      )
      .orderBy(sql`${t.ciRuns.ranAt} desc nulls last`, desc(t.ciRuns.githubRunId))
      .limit(opts.limit);
  }
}
