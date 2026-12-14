import type { CSSProperties } from "react";

/** Co-located styles for the run comparison. */
export const s = {
  wrap: {
    marginTop: 14,
    padding: 16,
    borderRadius: 10,
    border: "1px solid var(--border)",
    background: "var(--bg-surface)",
  } satisfies CSSProperties,
  header: { display: "flex", alignItems: "center", gap: 10, marginBottom: 10 } satisfies CSSProperties,
  h4: { fontSize: 14, fontWeight: 700 } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
  notice: {
    fontSize: 12.5,
    color: "var(--warn)",
    background: "var(--warn-bg)",
    padding: "8px 10px",
    borderRadius: 7,
    marginBottom: 10,
  } satisfies CSSProperties,
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 } satisfies CSSProperties,
  th: {
    textAlign: "left",
    fontSize: 11.5,
    fontWeight: 600,
    color: "var(--text-muted)",
    padding: "6px 8px",
    borderBottom: "1px solid var(--border)",
  } satisfies CSSProperties,
  rowHead: {
    textAlign: "left",
    fontWeight: 500,
    color: "var(--text-secondary)",
    padding: "7px 8px",
    borderBottom: "1px solid var(--border)",
  } satisfies CSSProperties,
  td: {
    padding: "7px 8px",
    borderBottom: "1px solid var(--border)",
    fontVariantNumeric: "tabular-nums",
  } satisfies CSSProperties,
  change: { fontWeight: 600 } satisfies CSSProperties,
} as const;
