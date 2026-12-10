import type { CSSProperties } from "react";

/** Co-located styles for the agent editor's Evals tab. */
export const s = {
  wrap: { maxWidth: 1100, display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  divider: { height: 1, background: "var(--border)", margin: "18px 0 10px" } satisfies CSSProperties,
} as const;
