/* evals.ts — pure rules of the M6 eval pipeline (SPEC-03), shared by the
   Turn-into-eval-case dialog, the agent Evals tab and the Eval Dashboard. */
import type { EvalRun, EvalRunStatus, FindingRecord } from "@devdigest/shared";

/** Refetch interval of a run list / run detail while a run is queued or running (AC-29). */
export const EVAL_POLL_MS = 5000;

/** Shown for a metric whose denominator is 0 (AC-24) or an unknown cost (EC-18). */
export const NO_VALUE = "—";

/** A queued or running run is still in progress and is polled (AC-29). */
export function isActive(status: EvalRunStatus): boolean {
  return status === "queued" || status === "running";
}

/** True while any listed run is still in progress. */
export function anyActive(runs: ReadonlyArray<Pick<EvalRun, "status">> | undefined): boolean {
  return !!runs?.some((r) => isActive(r.status));
}

/** A 0..1 metric as a whole percentage; `null` → "—" (AC-24). */
export function formatMetric(value: number | null | undefined): string {
  return value == null ? NO_VALUE : `${Math.round(value * 100)}%`;
}

/** Change of a metric from the older to the newer run; `null` if either is unknown (AC-28). */
export function metricDelta(older: number | null, newer: number | null): number | null {
  return older == null || newer == null ? null : newer - older;
}

/** A metric delta in percentage points: "+25 pp", "−20 pp", "±0 pp"; `null` → "—" (AC-28). */
export function formatPointDelta(delta: number | null): string {
  if (delta == null) return NO_VALUE;
  const pp = Math.round(delta * 100);
  return pp === 0 ? "±0 pp" : pp > 0 ? `+${pp} pp` : `−${-pp} pp`;
}

/** A count delta: "+2", "−1", "±0" (AC-28: invalid citations, passed cases). */
export function formatCountDelta(older: number, newer: number): string {
  const d = newer - older;
  return d === 0 ? "±0" : d > 0 ? `+${d}` : `−${-d}`;
}

/** Runs newest first by `created_at` (AC-27, AC-31); the input is not mutated. */
export function newestFirst<T extends Pick<EvalRun, "created_at">>(runs: readonly T[]): T[] {
  return [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** The two runs of a comparison ordered by `created_at` (AC-28). */
export function orderPair<T extends Pick<EvalRun, "created_at">>(a: T, b: T): { older: T; newer: T } {
  return Date.parse(a.created_at) <= Date.parse(b.created_at) ? { older: a, newer: b } : { older: b, newer: a };
}

/** Only an accepted or dismissed finding of an agent's review can become an eval case (AC-1). */
export function canTurnIntoCase(
  finding: Pick<FindingRecord, "accepted_at" | "dismissed_at">,
  agentId: string | null | undefined,
): boolean {
  return !!agentId && (!!finding.accepted_at || !!finding.dismissed_at);
}

/** The agent editor's Evals tab (G-7, AC-31). */
export function evalsTabHref(agentId: string): string {
  return `/agents/${agentId}?tab=evals`;
}
