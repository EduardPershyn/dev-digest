import { z } from 'zod';
import { Finding, Verdict } from './findings.js';
import {
  BlastRadius,
  Intent,
  IntentConfidence,
  IntentMissingContext,
  IntentSource,
  SmartDiff,
} from './brief.js';
import { RunSummary } from './trace.js';

/**
 * A2 — Review-Core API surface contracts. These extend the core
 * Review/Finding/Intent/SmartDiff contracts with the persisted/transport shapes
 * the reviewer endpoints return. A2 owns this file; the barrel re-exports it.
 *
 * Distinct from `Finding` (the raw LLM-output unit): `FindingRecord` adds the
 * persisted row identity + action timestamps so the UI can render accept/dismiss
 * state and the `review_id` it belongs to.
 */

export const FindingRecord = Finding.extend({
  review_id: z.string(),
  accepted_at: z.string().nullable(),
  dismissed_at: z.string().nullable(),
});
export type FindingRecord = z.infer<typeof FindingRecord>;

/** A persisted review with its kept findings + grounding summary. */
export const ReviewRecord = z.object({
  id: z.string(),
  pr_id: z.string(),
  agent_id: z.string().nullable(),
  run_id: z.string().nullable(),
  agent_name: z.string().nullish(),
  kind: z.enum(['summary', 'review']),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  score: z.number().int().nullable(),
  model: z.string().nullable(),
  grounding: z.string().nullish(),
  created_at: z.string(),
  findings: z.array(FindingRecord),
});
export type ReviewRecord = z.infer<typeof ReviewRecord>;

/**
 * M4 — one run with the review it stored (`GET /runs/:id`). `review` is null
 * while the run is in flight and when it failed, was cancelled or stored none.
 */
export const RunResult = RunSummary.extend({
  /** Null once the PR row is gone (`agent_runs.pr_id` is ON DELETE SET NULL). */
  pr_id: z.string().nullable(),
  review: ReviewRecord.nullable(),
});
export type RunResult = z.infer<typeof RunResult>;

/**
 * Response of `POST /pulls/:id/review`. Each requested agent produces a run that
 * streams over SSE at `/runs/:runId/events`; clients subscribe per run. The
 * persisted reviews are also returned once the (synchronous) run completes.
 */
export const ReviewRunTarget = z.object({
  run_id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
});
export type ReviewRunTarget = z.infer<typeof ReviewRunTarget>;

export const ReviewRunResponse = z.object({
  pr_id: z.string(),
  runs: z.array(ReviewRunTarget),
  reviews: z.array(ReviewRecord),
  /** SPEC-04: the parent run (= the runs' `batch_id`); null when no run was created. */
  multi_agent_run_id: z.string().nullable(),
});
export type ReviewRunResponse = z.infer<typeof ReviewRunResponse>;

/**
 * M3 — intent persisted for a PR (`GET /pulls/:id/intent`,
 * `POST /pulls/:id/intent/classify`). `stale` is computed on read: the PR head
 * sha or the classifier input hash changed since classification.
 */
export const PrIntentRecord = Intent.extend({
  pr_id: z.string(),
  confidence: IntentConfidence,
  sources: z.array(IntentSource),
  missing_context: z.array(IntentMissingContext),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  head_sha: z.string().nullable(),
  input_hash: z.string().nullable(),
  usage: z.object({
    tokens_in: z.number().int().nullable(),
    tokens_out: z.number().int().nullable(),
    cost_usd: z.number().nullable(),
  }),
  status: z.enum(['ok', 'failed']),
  error: z.string().nullable(),
  classified_at: z.string().nullable(),
  updated_at: z.string(),
  stale: z.boolean(),
});
export type PrIntentRecord = z.infer<typeof PrIntentRecord>;

export const PrIntentResponse = z.object({ intent: PrIntentRecord.nullable() });
export type PrIntentResponse = z.infer<typeof PrIntentResponse>;

/** Smart-diff response for a PR (the SmartDiff). */
export const SmartDiffResponse = SmartDiff;
export type SmartDiffResponse = z.infer<typeof SmartDiffResponse>;

/** M4 — why a blast map may be incomplete (mirrors repo-intel's `DegradedReason`). */
export const BlastDegradedReason = z.enum([
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
]);
export type BlastDegradedReason = z.infer<typeof BlastDegradedReason>;

/** M4 — blast radius of a PR's changed files (`GET /pulls/:id/blast`). */
export const BlastRadiusResponse = BlastRadius.extend({
  /** True when the index is missing or incomplete: callers may be missing from the map. */
  degraded: z.boolean(),
  reason: BlastDegradedReason.nullable(),
  /** Commit the caller lines belong to; null when the map did not come from the index. */
  indexed_sha: z.string().nullable(),
  /** Stored files of the PR; 0 = its details were never loaded. */
  changed_files: z.number().int(),
});
export type BlastRadiusResponse = z.infer<typeof BlastRadiusResponse>;
