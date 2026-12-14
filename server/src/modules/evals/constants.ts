/** SPEC-03 (M6 eval pipeline) — limits and fixed values of the evals module. */

/** NFR-4: a case's diff snapshot is capped at 256 KB of text; above it conversion is refused (413). */
export const DIFF_SNAPSHOT_CAP_BYTES = 262_144;

/** NFR-4: the PR description stored in a case, mirroring reviewer-core's `MAX_PR_DESCRIPTION_CHARS`. */
export const PR_DESCRIPTION_CAP = 4000;

/** NFR-2: at most 50 cases go into one run's snapshot; above it `POST /agents/:id/eval-runs` is 422. */
export const MAX_RUN_CASES = 50;

/** AC-31: the Eval Dashboard lists the 20 most recent runs of the workspace. */
export const RECENT_RUNS_LIMIT = 20;

/**
 * Finding kinds that ground on their file only (R24, AC-8). Mirrors `FULL_FILE_KINDS` in
 * `reviewer-core/src/grounding.ts`, which is not exported (the spec keeps reviewer-core unchanged).
 */
export const FULL_FILE_KINDS: ReadonlySet<string> = new Set([
  'secret_leak',
  'lethal_trifecta',
  'phantom',
  'hook',
]);

/** EC-14: the reason a queued/running eval run gets when the server boots and reaps it. */
export const INTERRUPTED = 'interrupted';
