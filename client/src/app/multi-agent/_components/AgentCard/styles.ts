import type { CSSProperties } from "react";

/** Co-located styles for AgentCard (Configure Run). */
export const s = {
  card: (checked: boolean): CSSProperties => ({
    border: "1px solid " + (checked ? "var(--accent)" : "var(--border)"),
    borderRadius: 10,
    background: "var(--bg-surface)",
    padding: 14,
    display: "flex",
    flexDirection: "column",
    gap: 8,
    minWidth: 0,
  }),
  head: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 } satisfies CSSProperties,
  name: { fontSize: 14, fontWeight: 600, color: "var(--text-primary)" } satisfies CSSProperties,
  disabled: {
    fontSize: 11.5,
    color: "var(--text-muted)",
    border: "1px solid var(--border)",
    borderRadius: 5,
    padding: "1px 6px",
  } satisfies CSSProperties,
  description: { fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5, margin: 0 } satisfies CSSProperties,
  estimates: { display: "flex", gap: 16, fontSize: 12.5, margin: 0 } satisfies CSSProperties,
  estimate: { display: "flex", gap: 6 } satisfies CSSProperties,
  estimateLabel: { color: "var(--text-muted)" } satisfies CSSProperties,
  estimateValue: { color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" } satisfies CSSProperties,
  missing: { color: "var(--text-muted)", fontStyle: "italic" } satisfies CSSProperties,
};
