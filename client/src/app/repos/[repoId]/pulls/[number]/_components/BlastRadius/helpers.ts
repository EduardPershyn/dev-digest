/* Pure display rules for BlastRadius (L1/L10): no React, no fetch. */
import type { BlastCaller, BlastRadiusResponse } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";

export type BlastState = "noFiles" | "noSymbols" | "noDownstream" | "list";

/** Which body the block renders. */
export function blastState(map: BlastRadiusResponse): BlastState {
  if (map.changed_files === 0) return "noFiles";
  if (map.changed_symbols.length === 0) return "noSymbols";
  return map.downstream.length === 0 ? "noDownstream" : "list";
}

export interface BlastTotals {
  symbols: number;
  callers: number;
  endpoints: number;
  crons: number;
}

/** Counts of the stats row: caller rows, and distinct endpoints and crons over all groups. */
export function blastTotals(map: BlastRadiusResponse): BlastTotals {
  return {
    symbols: map.changed_symbols.length,
    callers: map.downstream.reduce((n, d) => n + d.callers.length, 0),
    endpoints: new Set(map.downstream.flatMap((d) => d.endpoints_affected)).size,
    crons: new Set(map.downstream.flatMap((d) => d.crons_affected)).size,
  };
}

/** Counts of an incomplete map without callers would read as "no impact". */
export function showsStats(map: BlastRadiusResponse): boolean {
  if (map.changed_files === 0) return false;
  return !map.degraded || map.downstream.length > 0;
}

/** Changed symbols that have no group in the list. */
export function symbolsWithoutCallers(map: BlastRadiusResponse): number {
  const listed = new Set(map.downstream.map((d) => d.symbol));
  return map.changed_symbols.filter((s) => !listed.has(s.name)).length;
}

/** GitHub link of a caller line. The lines belong to the indexed commit of the default branch,
   not to the PR head. Undefined while the repo is unknown. */
export function callerHref(
  caller: BlastCaller,
  repoFullName: string | null,
  indexedSha: string | null,
  defaultBranch: string | null,
): string | undefined {
  const ref = indexedSha ?? defaultBranch;
  if (!repoFullName || !ref) return undefined;
  return githubBlobUrl(repoFullName, ref, caller.file, caller.line);
}
