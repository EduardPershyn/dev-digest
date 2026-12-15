import type { CSSProperties } from "react";

/** Co-located styles for the Configure Run page. */
export const s = {
  page: { padding: 28, maxWidth: 1100, display: "flex", flexDirection: "column", gap: 18 },
  h1: { fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em", margin: 0 },
  subtitle: { fontSize: 13.5, color: "var(--text-secondary)", margin: "4px 0 0" },
  field: { display: "flex", flexDirection: "column", gap: 6, maxWidth: 520 },
  fieldLabel: { fontSize: 12, fontWeight: 600, color: "var(--text-muted)", letterSpacing: 0.3 },
  section: { display: "flex", flexDirection: "column", gap: 10 },
  sectionHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sectionTitle: { fontSize: 14, fontWeight: 600, color: "var(--text-primary)", margin: 0 },
  placeholder: {
    border: "1px dashed var(--border-strong)",
    borderRadius: 10,
    padding: "36px 20px",
    textAlign: "center",
    fontSize: 13.5,
    color: "var(--text-muted)",
  },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 },
  emptyLink: { color: "var(--accent)", fontWeight: 600 },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 14,
    borderTop: "1px solid var(--border)",
    paddingTop: 14,
  },
  totals: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, fontSize: 13 },
  totalsValue: { color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" },
  partial: { fontSize: 12, color: "var(--warn)" },
} satisfies Record<string, CSSProperties>;
