import type { CSSProperties } from "react";

const targetBase: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  padding: "12px 14px",
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--bg-surface)",
};

/** Co-located styles for the wizard's Target step. */
export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 22, padding: 24 } satisfies CSSProperties,
  targets: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } satisfies CSSProperties,
  label: { gridColumn: "1 / -1", fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" } satisfies CSSProperties,
  target: { ...targetBase, cursor: "pointer" } satisfies CSSProperties,
  targetDisabled: { ...targetBase, cursor: "not-allowed", opacity: 0.55 } satisfies CSSProperties,
  targetText: { display: "flex", flexDirection: "column", gap: 3 } satisfies CSSProperties,
  targetName: { display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  recommended: { fontSize: 11, fontWeight: 500, color: "var(--ok)" } satisfies CSSProperties,
  soon: { fontSize: 11, fontWeight: 500, color: "var(--text-muted)" } satisfies CSSProperties,
  desc: { fontSize: 12, color: "var(--text-secondary)" } satisfies CSSProperties,
  field: { display: "flex", flexDirection: "column", gap: 6 } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  warn: { fontSize: 13, color: "var(--warn)" } satisfies CSSProperties,
  select: {
    padding: "10px 12px",
    borderRadius: 7,
    border: "1px solid var(--border-strong)",
    background: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontSize: 14,
  } satisfies CSSProperties,
} as const;
