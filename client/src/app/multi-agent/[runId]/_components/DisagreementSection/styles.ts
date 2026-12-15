import type { CSSProperties } from "react";

/** Co-located styles for the "Where agents disagree" section. */
export const s = {
  section: {
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-surface)",
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  head: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 },
  title: { fontSize: 15, fontWeight: 600, margin: 0, color: "var(--text-primary)" },
  toggle: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)", cursor: "pointer" },
  empty: { fontSize: 13, color: "var(--text-muted)", margin: 0 },
  rows: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 },
  row: { borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 },
  rowHead: { display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" },
  location: { fontSize: 12.5, color: "var(--text-secondary)" },
  rowTitle: { fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" },
  takes: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 },
  take: { display: "flex", alignItems: "center", gap: 10, fontSize: 13 },
  takeAgent: { minWidth: 120, color: "var(--text-secondary)", fontWeight: 500 },
  takeFinding: { display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 },
  takeTitle: { color: "var(--text-primary)" },
  didNotFlag: { color: "var(--text-muted)", fontStyle: "italic" },
  takeStatus: { color: "var(--text-muted)" },
} satisfies Record<string, CSSProperties>;
