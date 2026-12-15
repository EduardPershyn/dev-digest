import type { CSSProperties } from "react";
import type { CiRunStatus } from "@devdigest/shared";

const cell: CSSProperties = { padding: "10px 12px", verticalAlign: "top", fontSize: 13 };
const head: CSSProperties = {
  padding: "8px 12px",
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
  borderBottom: "1px solid var(--border)",
};

/** Status colour; the status is always also written as text (AC-26, NFR-4). */
export const statusColor: Record<CiRunStatus, string> = {
  succeeded: "var(--ok)",
  no_findings: "var(--ok)",
  failed: "var(--crit)",
  running: "var(--warn)",
};

/** Co-located styles for the shared CI runs table. */
export const s = {
  wrap: { border: "1px solid var(--border)", borderRadius: 10, overflow: "auto", background: "var(--bg-surface)" } satisfies CSSProperties,
  table: { width: "100%", borderCollapse: "collapse" } satisfies CSSProperties,
  th: { ...head, textAlign: "left" } satisfies CSSProperties,
  thNum: { ...head, textAlign: "right" } satisfies CSSProperties,
  tr: { borderBottom: "1px solid var(--border)" } satisfies CSSProperties,
  td: cell,
  tdNum: { ...cell, textAlign: "right" } satisfies CSSProperties,
  status: { fontWeight: 600 } satisfies CSSProperties,
  note: { display: "block", fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 } satisfies CSSProperties,
  muted: { color: "var(--text-muted)" } satisfies CSSProperties,
  link: { color: "var(--accent-text)", fontWeight: 500 } satisfies CSSProperties,
} as const;
