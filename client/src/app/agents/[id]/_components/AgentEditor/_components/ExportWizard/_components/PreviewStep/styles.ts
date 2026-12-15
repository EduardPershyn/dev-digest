import type { CSSProperties } from "react";

const fileBase: CSSProperties = {
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "7px 10px",
  borderRadius: 6,
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "transparent",
  background: "transparent",
  textAlign: "left",
  cursor: "pointer",
};

const code: CSSProperties = {
  width: "100%",
  height: 380,
  margin: 0,
  padding: "12px 14px",
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--code-bg)",
  color: "var(--text-primary)",
  fontSize: 12,
  lineHeight: 1.55,
  overflow: "auto",
  whiteSpace: "pre",
};

/** Co-located styles for the wizard's Preview step. */
export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 14, padding: 24 } satisfies CSSProperties,
  split: { display: "grid", gridTemplateColumns: "320px 1fr", gap: 16, minHeight: 0 } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 6, minWidth: 0 } satisfies CSSProperties,
  listTitle: { fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", color: "var(--text-muted)", textTransform: "uppercase" } satisfies CSSProperties,
  ul: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  file: { ...fileBase, color: "var(--text-secondary)" } satisfies CSSProperties,
  fileActive: { ...fileBase, background: "var(--bg-hover)", borderColor: "var(--border)", color: "var(--text-primary)" } satisfies CSSProperties,
  path: { fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } satisfies CSSProperties,
  editable: { fontSize: 11, color: "var(--accent-text)", flexShrink: 0 } satisfies CSSProperties,
  readOnly: { fontSize: 11, color: "var(--text-muted)", flexShrink: 0 } satisfies CSSProperties,
  pane: { minWidth: 0 } satisfies CSSProperties,
  pre: code,
  textarea: { ...code, resize: "vertical", outline: "none" } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", padding: "10px 12px", borderRadius: 7, border: "1px solid var(--crit)" } satisfies CSSProperties,
  warnings: { fontSize: 13, color: "var(--warn)", padding: "10px 12px", borderRadius: 7, border: "1px solid var(--border)" } satisfies CSSProperties,
  warningsTitle: { fontWeight: 600 } satisfies CSSProperties,
  warningList: { margin: "4px 0 0", paddingLeft: 18 } satisfies CSSProperties,
} as const;
