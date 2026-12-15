import type { CSSProperties } from "react";

/** Co-located styles for GroupChip. */
export const s = {
  chip: {
    display: "inline-flex",
    alignItems: "center",
    padding: "1px 7px",
    borderRadius: 99,
    border: "1px solid var(--border-strong)",
    background: "var(--bg-elevated)",
    color: "var(--text-secondary)",
    fontSize: 11.5,
    fontWeight: 500,
    whiteSpace: "nowrap",
  },
} satisfies Record<string, CSSProperties>;
