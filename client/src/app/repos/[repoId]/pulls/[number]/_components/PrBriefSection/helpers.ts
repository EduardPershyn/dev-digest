import type { BriefFacts, BriefSourceStatus, ReviewRecord, Verdict } from "@devdigest/shared";
import { REASON_CODES, type FactSource } from "./constants";

/** One fact source the brief was generated without (in full). */
export interface FactNotice {
  source: FactSource;
  status: Exclude<BriefSourceStatus, "used">;
  reason: string | null;
  /** `notice.reason.<source>.<reason>` when the code has a sentence, else null (shown raw). */
  messageKey: string | null;
  /** Attached documents that could not be read (specs only). */
  missing: string[];
}

const SOURCES = ["intent", "blast", "specs"] as const satisfies readonly FactSource[];

/** The sources that were partial or unavailable when the brief was generated (AC-4). */
export function factNotices(facts: BriefFacts): FactNotice[] {
  return SOURCES.flatMap((source) => {
    const fact = facts[source];
    if (fact.status === "used") return [];
    const known = fact.reason != null && REASON_CODES[source].includes(fact.reason);
    return [
      {
        source,
        status: fact.status,
        reason: fact.reason,
        messageKey: known ? `notice.reason.${source}.${fact.reason}` : null,
        missing: source === "specs" ? facts.specs.missing : [],
      },
    ];
  });
}

/** Removed model references: risk refs plus focus items. */
export function droppedCount(facts: BriefFacts): number {
  return facts.dropped.risk_refs + facts.dropped.focus;
}

export interface FileRef {
  path: string;
  line: number | null;
}

/** `path`, `path:n` or `path:n-m` → the path and the first line (G-6). */
export function parseFileRef(ref: string): FileRef {
  const m = /^(.+?):(\d+)(?:-\d+)?$/.exec(ref.trim());
  return m ? { path: m[1]!, line: Number(m[2]) } : { path: ref.trim(), line: null };
}

/** `$0.0123`, or null when the provider reported no cost. */
export function formatCost(costUsd: number | null): string | null {
  return costUsd == null ? null : `$${costUsd.toFixed(costUsd < 0.01 ? 4 : 3)}`;
}

/** What the verdict banner shows for one review. */
export interface VerdictSummary {
  verdict: Verdict;
  summary: string | null;
  score: number | null;
  findingsCount: number;
  blockers: number;
  agentName: string | null;
}

/** The latest review with a verdict (reviews come newest first), or null (AC-23). */
export function latestVerdict(reviews: readonly ReviewRecord[] | undefined): VerdictSummary | null {
  const review = reviews?.find((r) => r.verdict != null);
  if (!review || !review.verdict) return null;
  return {
    verdict: review.verdict,
    summary: review.summary,
    score: review.score,
    findingsCount: review.findings.length,
    blockers: review.findings.filter((f) => f.severity === "CRITICAL" && !f.dismissed_at).length,
    agentName: review.agent_name ?? null,
  };
}
