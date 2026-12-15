import type { CSSProperties } from "react";

/** Co-located styles for the multi-agent results page. */
export const s = {
  page: { padding: 28, display: "flex", flexDirection: "column", gap: 18, minWidth: 0 },
  header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" },
  h1: { fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em", margin: 0, wordBreak: "break-word" },
  meta: { fontSize: 13.5, color: "var(--text-secondary)", margin: "4px 0 0", fontVariantNumeric: "tabular-nums" },
  switch: { display: "flex", gap: 4 },
  muted: { fontSize: 13, color: "var(--text-muted)" },
  error: { fontSize: 13, color: "var(--crit)" },
  link: { color: "var(--accent)", fontWeight: 600 },
} satisfies Record<string, CSSProperties>;
