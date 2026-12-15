import type { CSSProperties } from "react";

/** Co-located styles for the CI Runs page (matches the Eval Dashboard's look, G-8). */
export const s = {
  page: { padding: 28, maxWidth: 1280, display: "flex", flexDirection: "column", gap: 14 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "flex-start", gap: 16 } satisfies CSSProperties,
  headerText: { flex: 1 } satisfies CSSProperties,
  h1: { margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em" } satisfies CSSProperties,
  subtitle: { fontSize: 13.5, color: "var(--text-secondary)", margin: "4px 0 0" } satisfies CSSProperties,
  banner: {
    fontSize: 13,
    color: "var(--warn)",
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--warn)",
    background: "var(--bg-surface)",
  } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)", padding: "8px 0" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--crit)", padding: "8px 0" } satisfies CSSProperties,
  card: { border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg-surface)" } satisfies CSSProperties,
  emptyBody: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
  link: { color: "var(--accent-text)", fontWeight: 600 } satisfies CSSProperties,
} as const;
