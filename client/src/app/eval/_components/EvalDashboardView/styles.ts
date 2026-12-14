import type { CSSProperties } from "react";
import type { EvalRunStatus } from "@devdigest/shared";

/** Status colour — always paired with the status text (NFR-6). */
const STATUS_COLOR: Record<EvalRunStatus, string> = {
  queued: "var(--text-muted)",
  running: "var(--accent)",
  done: "var(--ok)",
  failed: "var(--crit)",
};

/** Co-located styles for the Eval Dashboard. */
export const s = {
  page: { padding: 28, maxWidth: 1280 } satisfies CSSProperties,
  h1: { fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em" } satisfies CSSProperties,
  subtitle: { fontSize: 13.5, color: "var(--text-secondary)", margin: "4px 0 18px" } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", padding: "8px 0" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", padding: "8px 0" } satisfies CSSProperties,
  card: {
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-surface)",
    overflowX: "auto",
  } satisfies CSSProperties,
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 } satisfies CSSProperties,
  th: {
    textAlign: "left",
    fontSize: 11.5,
    fontWeight: 600,
    color: "var(--text-muted)",
    padding: "10px 12px",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  td: { padding: "10px 12px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" } satisfies CSSProperties,
  num: {
    padding: "10px 12px",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  } satisfies CSSProperties,
  truncate: { maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" } satisfies CSSProperties,
  agentLink: {
    display: "inline-block",
    maxWidth: 220,
    overflow: "hidden",
    textOverflow: "ellipsis",
    verticalAlign: "bottom",
    color: "var(--accent)",
    fontWeight: 600,
  } satisfies CSSProperties,
  status: (status: EvalRunStatus): CSSProperties => ({ fontWeight: 600, color: STATUS_COLOR[status] }),
} as const;
