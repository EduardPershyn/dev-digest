import type { CSSProperties } from "react";

/** Width of the Turn-into-eval-case modal. */
export const MODAL_WIDTH = 560;

/** Co-located styles for EvalCaseDialog. */
export const s = {
  body: { padding: "18px 24px", display: "flex", flexDirection: "column", gap: 14 } satisfies CSSProperties,
  field: { display: "flex", flexDirection: "column", gap: 6 } satisfies CSSProperties,
  label: { fontSize: 13, fontWeight: 600, color: "var(--text-secondary)" } satisfies CSSProperties,
  lineRow: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 } satisfies CSSProperties,
  hint: { fontSize: 12, color: "var(--text-muted)", lineHeight: 1.45 } satisfies CSSProperties,
  error: { fontSize: 12.5, color: "var(--crit)", lineHeight: 1.45 } satisfies CSSProperties,
  notice: {
    fontSize: 13,
    lineHeight: 1.5,
    color: "var(--text-primary)",
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg-surface)",
  } satisfies CSSProperties,
  link: { color: "var(--accent)", fontWeight: 500 } satisfies CSSProperties,
  caseName: {
    fontSize: 13,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  footer: { display: "flex", gap: 8, alignItems: "center" } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
} as const;
