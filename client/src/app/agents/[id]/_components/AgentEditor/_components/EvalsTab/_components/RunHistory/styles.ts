import type { CSSProperties } from "react";
import type { EvalRunStatus } from "@devdigest/shared";

/** Status colour — always paired with the status text (NFR-6). */
const STATUS_COLOR: Record<EvalRunStatus, string> = {
  queued: "var(--text-muted)",
  running: "var(--accent)",
  done: "var(--ok)",
  failed: "var(--crit)",
};

/** Co-located styles for the run history. */
export const s = {
  header: { display: "flex", alignItems: "center", gap: 8, marginBottom: 8 } satisfies CSSProperties,
  h3: { fontSize: 15, fontWeight: 700 } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", padding: "6px 0" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", padding: "6px 0" } satisfies CSSProperties,
  scroll: { overflowX: "auto" } satisfies CSSProperties,
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 } satisfies CSSProperties,
  th: {
    textAlign: "left",
    fontSize: 11.5,
    fontWeight: 600,
    color: "var(--text-muted)",
    padding: "6px 8px",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  td: { padding: "8px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" } satisfies CSSProperties,
  num: {
    padding: "8px",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  } satisfies CSSProperties,
  truncate: { maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" } satisfies CSSProperties,
  status: (status: EvalRunStatus): CSSProperties => ({ fontWeight: 600, color: STATUS_COLOR[status] }),
} as const;
