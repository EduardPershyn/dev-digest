import type { CSSProperties } from "react";
import type { MultiAgentRunAgent } from "@devdigest/shared";

/** Status colour — always next to the status text (NFR-3). */
const STATUS_COLOR: Record<MultiAgentRunAgent["status"], string> = {
  running: "var(--accent)",
  done: "var(--ok)",
  failed: "var(--crit)",
  cancelled: "var(--text-muted)",
};

/** Co-located styles for the Columns mode. */
export const s = {
  row: { display: "flex", gap: 12, overflowX: "auto", paddingBottom: 6 } satisfies CSSProperties,
  column: {
    flex: "0 0 300px",
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-surface)",
    padding: 14,
    display: "flex",
    flexDirection: "column",
    gap: 10,
    minWidth: 0,
  } satisfies CSSProperties,
  head: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 } satisfies CSSProperties,
  name: { fontSize: 14.5, fontWeight: 600, margin: 0, color: "var(--text-primary)" } satisfies CSSProperties,
  status: (status: MultiAgentRunAgent["status"]): CSSProperties => ({
    fontSize: 12,
    fontWeight: 600,
    color: STATUS_COLOR[status],
  }),
  meta: {
    display: "flex",
    gap: 12,
    fontSize: 12.5,
    color: "var(--text-secondary)",
    fontVariantNumeric: "tabular-nums",
  } satisfies CSSProperties,
  error: { fontSize: 12.5, color: "var(--crit)", margin: 0, wordBreak: "break-word" } satisfies CSSProperties,
  findings: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  finding: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    padding: "8px 10px",
    display: "flex",
    flexDirection: "column",
    gap: 4,
  } satisfies CSSProperties,
  findingHead: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } satisfies CSSProperties,
  findingTitle: { fontSize: 13, fontWeight: 600, color: "var(--text-primary)" } satisfies CSSProperties,
  location: { fontSize: 11.5, color: "var(--text-muted)", wordBreak: "break-all" } satisfies CSSProperties,
  noFindings: { fontSize: 12.5, color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  footer: { marginTop: "auto" } satisfies CSSProperties,
};
