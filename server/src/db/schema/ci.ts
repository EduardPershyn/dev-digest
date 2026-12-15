import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  timestamp,
  doublePrecision,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { workspaces } from './core';
import { agents } from './agents';
import { agentRuns } from './runs';

// ============================================================ Export to CI (SPEC-04)

/** One agent exported to one repository. A re-export upserts on (agent, repo, target). */
export const ciInstallations = pgTable(
  'ci_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    repo: text('repo').notNull(),
    targetType: text('target_type', { enum: ['gha', 'circle', 'jenkins', 'cli'] }).notNull(),
    installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
    /** Set on every re-export; the newest row per repo is the active installation. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    agentRepoTargetUq: uniqueIndex('ci_installations_agent_repo_target_uq').on(
      t.agentId,
      t.repo,
      t.targetType,
    ),
  }),
);

/**
 * One GitHub Actions run of `devdigest-review.yml`, ingested on refresh. Keyed by
 * (workspace, github_run_id) so a run is recorded at most once; it outlives its
 * installation and agent (both SET NULL).
 */
export const ciRuns = pgTable(
  'ci_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    githubRunId: bigint('github_run_id', { mode: 'number' }).notNull(),
    ciInstallationId: uuid('ci_installation_id').references(() => ciInstallations.id, {
      onDelete: 'set null',
    }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    agentRunId: uuid('agent_run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    repo: text('repo').notNull(),
    prNumber: integer('pr_number'),
    ranAt: timestamp('ran_at', { withTimezone: true }),
    status: text('status'),
    /** Why a run failed without counts ("runner error, no result", "invalid result artifact", …). */
    reason: text('reason'),
    findingsCount: integer('findings_count'),
    blockers: integer('blockers'),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms'),
    githubUrl: text('github_url'),
    /** The `agent` named by the result artifact (attribution always uses the installation). */
    artifactAgent: text('artifact_agent'),
    source: text('source'),
  },
  (t) => ({
    wsGithubRunUq: uniqueIndex('ci_runs_ws_github_run_uq').on(t.workspaceId, t.githubRunId),
    wsRanAtIdx: index('ci_runs_ws_ran_at_idx').on(t.workspaceId, t.ranAt.desc()),
  }),
);
