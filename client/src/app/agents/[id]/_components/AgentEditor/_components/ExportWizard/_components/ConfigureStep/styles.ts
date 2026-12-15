import type { CSSProperties } from "react";

const chipBase: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  padding: "5px 12px",
  borderRadius: 6,
  fontSize: 13,
  cursor: "pointer",
};

const boxBase: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: "12px 14px",
  borderRadius: 8,
  fontSize: 13,
};

/** Co-located styles for the wizard's Configure step. */
export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 20, padding: 24 } satisfies CSSProperties,
  fieldset: { display: "flex", flexDirection: "column", gap: 8, border: "none", margin: 0, padding: 0 } satisfies CSSProperties,
  label: { fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" } satisfies CSSProperties,
  hint: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  warn: { fontSize: 13, color: "var(--warn)" } satisfies CSSProperties,
  chips: { display: "flex", gap: 8, flexWrap: "wrap" } satisfies CSSProperties,
  chip: { ...chipBase, border: "1px solid var(--border)", color: "var(--text-secondary)" } satisfies CSSProperties,
  chipOn: {
    ...chipBase,
    border: "1px solid var(--accent)",
    background: "var(--accent-bg)",
    color: "var(--accent-text)",
  } satisfies CSSProperties,
  radios: { display: "flex", gap: 18, flexWrap: "wrap" } satisfies CSSProperties,
  radio: { display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" } satisfies CSSProperties,
  box: { ...boxBase, border: "1px solid var(--border)", background: "var(--bg-surface)" } satisfies CSSProperties,
  secrets: { margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 } satisfies CSSProperties,
  info: { ...boxBase, border: "1px solid var(--accent)", background: "var(--accent-bg)" } satisfies CSSProperties,
} as const;
