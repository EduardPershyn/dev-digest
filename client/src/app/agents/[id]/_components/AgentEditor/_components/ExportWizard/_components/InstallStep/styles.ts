import type { CSSProperties } from "react";

const methodBase: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  padding: "12px 14px",
  borderRadius: 8,
  borderWidth: 1,
  borderStyle: "solid",
  cursor: "pointer",
};

/** Co-located styles for the wizard's Install step. */
export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 16, padding: 24 } satisfies CSSProperties,
  methods: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } satisfies CSSProperties,
  method: { ...methodBase, borderColor: "var(--border)", background: "var(--bg-surface)" } satisfies CSSProperties,
  methodOn: { ...methodBase, borderColor: "var(--accent)", background: "var(--accent-bg)" } satisfies CSSProperties,
  methodText: { display: "flex", flexDirection: "column", gap: 4 } satisfies CSSProperties,
  methodTitle: { fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  methodBody: { fontSize: 12.5, color: "var(--text-secondary)" } satisfies CSSProperties,
  actions: { display: "flex", gap: 10 } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", padding: "10px 12px", borderRadius: 7, border: "1px solid var(--crit)" } satisfies CSSProperties,
  done: { display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--ok)" } satisfies CSSProperties,
  warnings: { fontSize: 13, color: "var(--warn)", padding: "10px 12px", borderRadius: 7, border: "1px solid var(--border)" } satisfies CSSProperties,
  warningsTitle: { fontWeight: 600 } satisfies CSSProperties,
  warningList: { margin: "4px 0 0", paddingLeft: 18 } satisfies CSSProperties,
  link: { color: "var(--accent-text)", fontWeight: 600 } satisfies CSSProperties,
} as const;
