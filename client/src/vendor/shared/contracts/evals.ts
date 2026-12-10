import { z } from 'zod';
import { Finding, FindingKind, Severity } from './findings.js';
import { Provider, ReviewStrategy, SkillSource, SkillType } from './knowledge.js';

/**
 * M6 (SPEC-03) — eval pipeline contracts: a regression dataset of eval cases per agent, runs over
 * a snapshot of it, and mechanical scores (recall, precision, grounding pass rate).
 *
 * This file is BYTE-IDENTICAL in `server/src/vendor/shared` and `client/src/vendor/shared`;
 * `server/test/evals-contracts.test.ts` fails on any difference. Edit both copies together.
 */

// ---------------------------------------------------------------- enums

export const EvalExpectationKind = z.enum(['must_find', 'must_not_flag']);
export type EvalExpectationKind = z.infer<typeof EvalExpectationKind>;

export const EvalExpectationStatus = z.enum(['draft', 'confirmed']);
export type EvalExpectationStatus = z.infer<typeof EvalExpectationStatus>;

export const EvalRunStatus = z.enum(['queued', 'running', 'done', 'failed']);
export type EvalRunStatus = z.infer<typeof EvalRunStatus>;

export const EvalCaseResultStatus = z.enum(['scored', 'error']);
export type EvalCaseResultStatus = z.infer<typeof EvalCaseResultStatus>;

export const EvalExpectationSource = z.enum(['finding', 'seed']);
export type EvalExpectationSource = z.infer<typeof EvalExpectationSource>;

// ---------------------------------------------------------------- dataset

/** One labelled location of a case. `source: 'finding'` with a null id = source deleted (EC-7). */
export const EvalExpectation = z.object({
  id: z.string(),
  case_id: z.string(),
  kind: EvalExpectationKind,
  status: EvalExpectationStatus,
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  title: z.string(),
  severity: Severity.nullable(),
  finding_kind: FindingKind,
  source: EvalExpectationSource,
  source_finding_id: z.string().nullable(),
});
export type EvalExpectation = z.infer<typeof EvalExpectation>;

export const EvalSourcePr = z.object({
  id: z.string().nullable(),
  number: z.number().int(),
  repo_full_name: z.string(),
});
export type EvalSourcePr = z.infer<typeof EvalSourcePr>;

/** A case row of the Evals tab. Counts are of CONFIRMED expectations only. */
export const EvalCaseSummary = z.object({
  id: z.string(),
  agent_id: z.string(),
  name: z.string(),
  source_pr: EvalSourcePr.nullable(),
  head_sha: z.string().nullable(),
  must_find_count: z.number().int(),
  must_not_flag_count: z.number().int(),
  has_draft: z.boolean(),
  created_at: z.string(),
});
export type EvalCaseSummary = z.infer<typeof EvalCaseSummary>;

export const EvalCaseDetail = EvalCaseSummary.extend({
  diff: z.string(),
  pr_description: z.string().nullable(),
  expectations: z.array(EvalExpectation),
});
export type EvalCaseDetail = z.infer<typeof EvalCaseDetail>;

/** `runnable_cases` = cases with at least one confirmed expectation (Run eval count, AC-19). */
export const EvalCaseList = z.object({
  dataset_version: z.number().int(),
  runnable_cases: z.number().int(),
  cases: z.array(EvalCaseSummary),
});
export type EvalCaseList = z.infer<typeof EvalCaseList>;

/** What the Turn-into-eval-case dialog needs before Save (read-only preview). */
export const EvalCaseTarget = z.object({
  finding_id: z.string(),
  existing_case: z.object({ id: z.string(), name: z.string() }).nullable(),
  suggested_name: z.string(),
  already_in: z.object({ case_id: z.string(), case_name: z.string() }).nullable(),
});
export type EvalCaseTarget = z.infer<typeof EvalCaseTarget>;

const CaseName = z.string().trim().min(1).max(200);
const ExpectationFile = z.string().min(1).max(500);
const ExpectationTitle = z.string().min(1).max(300);
/** Bounded so a line number always fits the `integer` columns and can't make validation slow. */
const LineNumber = z.number().int().min(1).max(1_000_000);

/** Body of `POST /findings/:id/eval-case`. */
export const EvalCaseFromFindingInput = z
  .object({
    kind: EvalExpectationKind,
    file: ExpectationFile,
    start_line: LineNumber,
    end_line: LineNumber,
    title: ExpectationTitle,
    severity: Severity.optional(),
    case_name: CaseName.optional(),
  })
  .refine((v) => v.start_line <= v.end_line, {
    message: 'start_line must be ≤ end_line',
    path: ['end_line'],
  });
export type EvalCaseFromFindingInput = z.infer<typeof EvalCaseFromFindingInput>;

/** Body of `PATCH /eval-cases/:id`. */
export const EvalCasePatch = z.object({ name: CaseName });
export type EvalCasePatch = z.infer<typeof EvalCasePatch>;

/** Body of `PATCH /eval-expectations/:id` (start ≤ end is checked against the merged row). */
export const EvalExpectationPatch = z
  .object({
    kind: EvalExpectationKind,
    file: ExpectationFile,
    start_line: LineNumber,
    end_line: LineNumber,
    title: ExpectationTitle,
  })
  .partial();
export type EvalExpectationPatch = z.infer<typeof EvalExpectationPatch>;

export const EvalCaseSaveResult = z.object({
  case: EvalCaseDetail,
  expectation_id: z.string(),
  dataset_version: z.number().int(),
});
export type EvalCaseSaveResult = z.infer<typeof EvalCaseSaveResult>;

// ---------------------------------------------------------------- runs

/** Run metrics (AC-24). A metric whose denominator is 0 is `null` ("—"). */
export const EvalMetrics = z.object({
  recall: z.number().min(0).max(1).nullable(),
  precision: z.number().min(0).max(1).nullable(),
  grounding_pass_rate: z.number().min(0).max(1).nullable(),
  invalid_citations: z.number().int(),
  cases_passed: z.number().int(),
  cases_scored: z.number().int(),
  cases_errored: z.number().int(),
  cases_total: z.number().int(),
});
export type EvalMetrics = z.infer<typeof EvalMetrics>;

/** The agent configuration a run used, skills resolved (bodies, in link order) at POST time. */
export const EvalRunConfig = z.object({
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  strategy: ReviewStrategy,
  agent_version: z.number().int(),
  skills: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      version: z.number().int(),
      type: SkillType,
      source: SkillSource,
      description: z.string(),
      body: z.string(),
    }),
  ),
});
export type EvalRunConfig = z.infer<typeof EvalRunConfig>;

/** One case as copied into a run (confirmed expectations only). */
export const EvalSnapshotCase = z.object({
  case_id: z.string(),
  name: z.string(),
  diff: z.string(),
  pr_description: z.string().nullable(),
  expectations: z.array(
    z.object({
      id: z.string(),
      kind: EvalExpectationKind,
      file: z.string(),
      start_line: z.number().int(),
      end_line: z.number().int(),
      title: z.string(),
      finding_kind: FindingKind,
    }),
  ),
});
export type EvalSnapshotCase = z.infer<typeof EvalSnapshotCase>;

export const EvalRun = z.object({
  id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
  status: EvalRunStatus,
  error: z.string().nullable(),
  provider: z.string(),
  model: z.string(),
  agent_version: z.number().int(),
  dataset_version: z.number().int(),
  snapshot_hash: z.string(),
  case_count: z.number().int(),
  metrics: EvalMetrics.nullable(),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int().nullable(),
  created_at: z.string(),
  finished_at: z.string().nullable(),
});
export type EvalRun = z.infer<typeof EvalRun>;

export const EvalCaseMetrics = z.object({
  must_find_total: z.number().int(),
  must_find_matched: z.number().int(),
  must_not_flag_total: z.number().int(),
  must_not_flag_hit: z.number().int(),
  kept: z.number().int(),
  dropped: z.number().int(),
});
export type EvalCaseMetrics = z.infer<typeof EvalCaseMetrics>;

export const EvalCaseResult = z.object({
  case_id: z.string(),
  case_name: z.string(),
  status: EvalCaseResultStatus,
  error: z.string().nullable(),
  kept: z.array(Finding),
  dropped: z.array(z.object({ finding: Finding, reason: z.string() })),
  metrics: EvalCaseMetrics,
  passed: z.boolean(),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResult>;

export const EvalRunDetail = EvalRun.extend({
  results: z.array(EvalCaseResult),
});
export type EvalRunDetail = z.infer<typeof EvalRunDetail>;
