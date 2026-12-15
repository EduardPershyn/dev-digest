import type { CSSProperties } from "react";

/** Co-located styles for the Export Wizard shell. */
export const s = {
  body: { display: "flex", flexDirection: "column" } satisfies CSSProperties,
  steps: { padding: "18px 24px 0" } satisfies CSSProperties,
  footer: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
} as const;
