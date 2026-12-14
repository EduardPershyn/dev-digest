import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  doublePrecision,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { now } from './_shared';
import { workspaces } from './core';
import { pullRequests } from './pulls';
import { agents } from './agents';
import { findings } from './reviews';

// ============================================================ Eval (M6, SPEC-03) / Conformance / Compose

/**
 * One eval case = one PR diff snapshot of one agent + its expectations (`eval_expectations`).
 * `input_diff` is the unified-diff snapshot; `input_meta` = `{ repo_full_name, pr_number, source }`.
 */
export const evalCases = pgTable(
  'eval_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerKind: text('owner_kind', { enum: ['skill', 'agent'] }).notNull(),
    ownerId: uuid('owner_id').notNull(),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    sourcePrId: uuid('source_pr_id').references(() => pullRequests.id, { onDelete: 'set null' }),
    headSha: text('head_sha'),
    name: text('name').notNull(),
    inputDiff: text('input_diff'),
    inputMeta: jsonb('input_meta'),
    prDescription: text('pr_description'),
    notes: text('notes'),
    createdAt: now(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    agentNameUq: uniqueIndex('eval_cases_agent_name_uq').on(t.agentId, t.name),
    agentPrShaUq: uniqueIndex('eval_cases_agent_pr_sha_uq').on(t.agentId, t.sourcePrId, t.headSha),
    sourcePrIdx: index('eval_cases_source_pr_idx').on(t.sourcePrId),
  }),
);

/** A labelled location of a case: `must_find` (confirmed) or `must_not_flag` (draft until confirmed). */
export const evalExpectations = pgTable(
  'eval_expectations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => evalCases.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['must_find', 'must_not_flag'] }).notNull(),
    status: text('status', { enum: ['draft', 'confirmed'] }).notNull(),
    file: text('file').notNull(),
    startLine: integer('start_line').notNull(),
    endLine: integer('end_line').notNull(),
    title: text('title').notNull(),
    severity: text('severity', { enum: ['CRITICAL', 'WARNING', 'SUGGESTION'] }),
    findingKind: text('finding_kind').notNull().default('finding'),
    source: text('source', { enum: ['finding', 'seed'] }).notNull(),
    sourceFindingId: uuid('source_finding_id').references(() => findings.id, {
      onDelete: 'set null',
    }),
    createdAt: now(),
  },
  (t) => ({
    caseIdx: index('eval_expectations_case_idx').on(t.caseId),
    sourceFindingUq: uniqueIndex('eval_expectations_source_finding_uq').on(t.sourceFindingId),
  }),
);

/** Dataset version per agent: bumped in the same transaction as every case/expectation change. */
export const evalDatasets = pgTable('eval_datasets', {
  agentId: uuid('agent_id')
    .primaryKey()
    .references(() => agents.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(0),
});

/** One eval run of an agent over a snapshot of its dataset; config + snapshot make it reproducible. */
export const evalRuns = pgTable(
  'eval_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['queued', 'running', 'done', 'failed'] }).notNull(),
    error: text('error'),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    agentVersion: integer('agent_version').notNull(),
    config: jsonb('config').notNull(),
    datasetVersion: integer('dataset_version').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    caseCount: integer('case_count').notNull(),
    recall: doublePrecision('recall'),
    precision: doublePrecision('precision'),
    groundingPassRate: doublePrecision('grounding_pass_rate'),
    invalidCitations: integer('invalid_citations'),
    casesPassed: integer('cases_passed'),
    casesScored: integer('cases_scored'),
    casesErrored: integer('cases_errored'),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms'),
    createdAt: now(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => ({
    activeUq: uniqueIndex('eval_runs_agent_active_uq')
      .on(t.agentId)
      .where(sql`${t.status} in ('queued', 'running')`),
    wsCreatedIdx: index('eval_runs_ws_created_idx').on(t.workspaceId, t.createdAt.desc()),
    agentCreatedIdx: index('eval_runs_agent_created_idx').on(t.agentId, t.createdAt.desc()),
  }),
);

/** Per-case result of a run. `case_id` has no FK: it names a snapshot case that may be gone. */
export const evalRunResults = pgTable(
  'eval_run_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => evalRuns.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').notNull(),
    caseName: text('case_name').notNull(),
    status: text('status', { enum: ['scored', 'error'] }).notNull(),
    error: text('error'),
    kept: jsonb('kept').notNull(),
    dropped: jsonb('dropped').notNull(),
    metrics: jsonb('metrics').notNull(),
    passed: boolean('passed').notNull(),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms').notNull(),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    createdAt: now(),
  },
  (t) => ({ runIdx: index('eval_run_results_run_idx').on(t.runId) }),
);

export const conformanceChecks = pgTable('conformance_checks', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  specId: text('spec_id').notNull(),
  completenessPct: doublePrecision('completeness_pct'),
  items: jsonb('items'),
});

export const composedReviews = pgTable('composed_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  verdict: text('verdict'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  githubReviewId: text('github_review_id'),
});
