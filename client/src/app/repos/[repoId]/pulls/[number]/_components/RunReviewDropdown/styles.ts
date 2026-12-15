import type { CSSProperties } from "react";
import { PICKER_WIDTH } from "./constants";

/** Co-located styles for RunReviewDropdown (the "Pick agents to run" popover). The panel
   mirrors the kit's Dropdown panel, which takes only items and cannot hold checkboxes. */
export const s = {
  root: { position: "relative", display: "inline-block" },
  mergedTrigger: { opacity: 0.6 },
  panel: {
    position: "absolute",
    top: "calc(100% + 6px)",
    right: 0,
    width: PICKER_WIDTH,
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-strong)",
    borderRadius: 9,
    boxShadow: "var(--shadow-modal)",
    padding: 10,
    zIndex: 40,
    animation: "ddpop .12s ease",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  heading: {
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    color: "var(--text-muted)",
  },
  merged: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-secondary)" },
  mergedIcon: { color: "var(--warn)", flexShrink: 0 },
  list: { display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto" },
  agentLabel: { display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 },
  agentName: { color: "var(--text-primary)" },
  hint: { fontSize: 12, color: "var(--text-muted)" },
  divider: { height: 1, background: "var(--border)" },
  footer: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 },
} satisfies Record<string, CSSProperties>;
