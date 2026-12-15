import { z } from 'zod';
import { Severity, Verdict } from './findings.js';
import { FindingRecord } from './review-api.js';

/**
 * A5 — Observability / Multi-agent contracts (L07).
 *
 * These are NEW contracts (A5 owns this file; the barrel re-exports it). They
 * sit alongside A2's `review-api.ts`:
 *   - MultiAgentRun        a multi-agent run with its agents and finding groups
 *                          (GET /multi-agent/runs/:id, SPEC-04)
 *   - RunEstimate          an agent's time / cost estimate (GET /multi-agent/estimates)
 *   - AgentStats           per-agent quality aggregates (GET /agents/:id/stats)
 *   - CuratorResult        the cross-session memory curator outcome
 *
 * The single-document run trace itself stays in `contracts/trace.ts` (RunTrace).
 */

// ---------------------------------------------------------------------------
// Multi-Agent Review (SPEC-04)
// ---------------------------------------------------------------------------

/** One agent run of a multi-agent run, with the findings of its review. */
export const MultiAgentRunAgent = z.object({
  run_id: z.string(),
  /** Null once the agent is deleted (`agent_runs.agent_id` is ON DELETE SET NULL). */
  agent_id: z.string().nullable(),
  /** Null when the agent is gone: shown as "Unknown agent". */
  agent_name: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: z.enum(['running', 'done', 'failed', 'cancelled']),
  error: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  tokens_in: z.number().int().nullable(),
  tokens_out: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  score: z.number().int().nullable(),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  findings: z.array(FindingRecord),
});
export type MultiAgentRunAgent = z.infer<typeof MultiAgentRunAgent>;

/** One original finding inside a group, with its attribution. */
export const FindingGroupMember = z.object({
  finding_id: z.string(),
  agent_id: z.string().nullable(),
  run_id: z.string(),
  severity: Severity,
  title: z.string(),
});
export type FindingGroupMember = z.infer<typeof FindingGroupMember>;

/**
 * Findings of different agents about the same code (same file, overlapping lines, same category
 * or similar title). Computed on read, never stored. `id`, location and title are the first
 * member's. `conflict`: the members' severities differ, or a `done` agent of the run has no member.
 */
export const FindingGroup = z.object({
  id: z.string(),
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  title: z.string(),
  members: z.array(FindingGroupMember),
  conflict: z.boolean(),
});
export type FindingGroup = z.infer<typeof FindingGroup>;

/** Response of GET /multi-agent/runs/:id. `id` equals the `batch_id` of its agent runs. */
export const MultiAgentRun = z.object({
  id: z.string(),
  pr_id: z.string(),
  pr_number: z.number().int(),
  pr_title: z.string(),
  repo_full_name: z.string().nullable(),
  head_sha: z.string().nullable(),
  ran_at: z.string(),
  agents: z.array(MultiAgentRunAgent),
  groups: z.array(FindingGroup),
});
export type MultiAgentRun = z.infer<typeof MultiAgentRun>;

/** Mean duration / cost of an agent's `done` runs with its current model; null = no estimate yet. */
export const RunEstimate = z.object({
  agent_id: z.string(),
  duration_ms: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
});
export type RunEstimate = z.infer<typeof RunEstimate>;

/** Response of GET /multi-agent/estimates. */
export const RunEstimates = z.array(RunEstimate);
export type RunEstimates = z.infer<typeof RunEstimates>;

// ---------------------------------------------------------------------------
// Per-agent Stats (GET /agents/:id/stats)
// ---------------------------------------------------------------------------

/** A single (date, value) point for a sparkline/trend. */
export const StatPoint = z.object({ label: z.string(), value: z.number() });
export type StatPoint = z.infer<typeof StatPoint>;

export const AgentStats = z.object({
  agent_id: z.string(),
  agent_name: z.string(),
  runs: z.number().int(),
  findings_total: z.number().int(),
  /** accept-rate is the headline quality signal. 0..1 over acted findings. */
  accepted: z.number().int(),
  dismissed: z.number().int(),
  pending: z.number().int(),
  accept_rate: z.number().nullable(),
  dismiss_rate: z.number().nullable(),
  avg_findings_per_run: z.number().nullable(),
  total_cost_usd: z.number().nullable(),
  avg_cost_usd: z.number().nullable(),
  avg_latency_ms: z.number().nullable(),
  findings_by_severity: z.object({
    CRITICAL: z.number().int(),
    WARNING: z.number().int(),
    SUGGESTION: z.number().int(),
  }),
  /** recent runs for a small trend chart (oldest→newest). */
  trend: z.array(StatPoint),
});
export type AgentStats = z.infer<typeof AgentStats>;

// ---------------------------------------------------------------------------
// Cross-session memory curator
// ---------------------------------------------------------------------------

/** A merge the curator performed (or would perform in dry-run). */
export const CuratorMerge = z.object({
  kept_id: z.string(),
  merged_ids: z.array(z.string()),
  content: z.string(),
  similarity: z.number(),
});
export type CuratorMerge = z.infer<typeof CuratorMerge>;

export const CuratorResult = z.object({
  scanned: z.number().int(),
  merges: z.array(CuratorMerge),
  removed: z.number().int(),
  dry_run: z.boolean(),
});
export type CuratorResult = z.infer<typeof CuratorResult>;
