import type { CSSProperties } from "react";

/** Co-located styles for the Tabs + detail mode. */
export const s = {
  wrap: {
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-surface)",
    overflow: "hidden",
  },
  panel: { padding: 16, display: "flex", flexDirection: "column", gap: 12 },
  head: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" },
  headMain: {
    display: "flex",
    alignItems: "center",
    gap: 14,
    fontSize: 13,
    color: "var(--text-secondary)",
    fontVariantNumeric: "tabular-nums",
  },
  status: { fontWeight: 600, color: "var(--text-primary)" },
  error: { fontSize: 13, color: "var(--crit)", margin: 0, wordBreak: "break-word" },
  summary: { display: "flex", flexDirection: "column", gap: 4 },
  summaryLabel: { fontSize: 12, fontWeight: 600, color: "var(--text-muted)" },
  summaryText: { fontSize: 13.5, color: "var(--text-primary)", margin: 0, lineHeight: 1.5 },
  findings: { display: "flex", flexDirection: "column", gap: 10 },
  findingWrap: { display: "flex", flexDirection: "column", gap: 6 },
  noFindings: { fontSize: 13, color: "var(--text-muted)", margin: 0 },
} satisfies Record<string, CSSProperties>;
