import type { IconName } from "@devdigest/ui";
import type { RiskSeverity } from "@devdigest/shared";

/** Severity → colour and icon; the text label comes from `brief.severity` (NFR-6). */
export const SEVERITY_META: Record<RiskSeverity, { c: string; bg: string; icon: IconName }> = {
  high: { c: "var(--crit)", bg: "var(--crit-bg)", icon: "AlertOctagon" },
  medium: { c: "var(--warn)", bg: "var(--warn-bg)", icon: "AlertTriangle" },
  low: { c: "var(--info)", bg: "var(--info-bg)", icon: "Info" },
};

/** Risk kind → icon (G-5); unknown kinds use DEFAULT_KIND_ICON. */
export const KIND_ICON: Record<string, IconName> = {
  security: "Shield",
  performance: "Zap",
  perf: "Zap",
  bug: "Bug",
  correctness: "Bug",
  tests: "FlaskConical",
  test: "FlaskConical",
  data: "Database",
  dependency: "Boxes",
  dependencies: "Boxes",
  compatibility: "Boxes",
  behaviour: "Activity",
  behavior: "Activity",
};
export const DEFAULT_KIND_ICON: IconName = "AlertTriangle";

export type FactSource = "intent" | "blast" | "specs";

/** Reason codes the server writes per source (`brief/helpers.ts` `intentFact`, `blastFact`,
    `BriefService.specs`); each has a sentence under `brief.notice.reason`. Any other code is
    shown raw, so a new server code never breaks the notice. */
export const REASON_CODES: Record<FactSource, readonly string[]> = {
  intent: ["none", "failed", "error"],
  blast: ["no_data", "flag_off", "index_failed", "index_partial", "repo_too_large", "error"],
  specs: ["none", "not_cloned", "missing", "error"],
};
