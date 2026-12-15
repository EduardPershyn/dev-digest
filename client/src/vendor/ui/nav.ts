/* nav.ts — sidebar nav groups + keyboard shortcut registry.
   hrefs use :repoId token; the web app fills it from the active repo. */
import type { IconName } from "./icons";

export interface NavItemDef {
  key: string;
  label: string;
  icon: IconName;
  /** Route template; :repoId is replaced with the active repo id by the app. */
  href: string;
  /** Optional g-nav shortcut suffix (e.g. "p" → g then p). */
  gKey?: string;
  badge?: string;
}

export interface NavGroup {
  section: string;
  items: NavItemDef[];
}

export const NAV: NavGroup[] = [
  {
    section: "WORKSPACE",
    items: [
      { key: "pulls", label: "Pull Requests", icon: "GitPullRequest", href: "/repos/:repoId/pulls", gKey: "p" },
    ],
  },
  {
    // M2 — Skills Lab: reusable text-only skills + the agents that use them.
    section: "SKILLS LAB",
    items: [
      { key: "skills", label: "Skills", icon: "Sparkles", href: "/skills", gKey: "s" },
      { key: "agents", label: "Agents", icon: "Cpu", href: "/agents", gKey: "a" },
      // M6 — recent eval runs of every agent (specs/M6-eval-pipeline.md, AC-30/31). No g-shortcut.
      { key: "eval", label: "Eval Dashboard", icon: "BarChart", href: "/eval" },
      {
        key: "conventions",
        label: "Conventions",
        icon: "ListChecks",
        href: "/repos/:repoId/conventions",
        gKey: "c",
      },
      // M5 — read-only browser of the repo's Markdown documents (attach them in the
      // agent / skill Context tabs). No g-shortcut yet (specs/M5-project-context.md, Later).
      { key: "context", label: "Project Context", icon: "FileText", href: "/repos/:repoId/context" },
    ],
  },
  {
    // GLOBAL — screens across repositories, no g-shortcuts. M7 Multi-Agent Review: Configure Run
    // (/multi-agent) and its results pages (specs/multi-agent-review.md, AC-11). SPEC-04 Export to
    // CI: CI runs of every agent exported to GitHub Actions (specs/export-to-ci.md, AC-33).
    section: "GLOBAL",
    items: [
      { key: "multi-agent", label: "Multi-Agent Review", icon: "Users", href: "/multi-agent" },
      { key: "ci-runs", label: "CI Runs", icon: "Workflow", href: "/ci-runs" },
    ],
  },
];

export const SETTINGS_ITEM: NavItemDef = {
  key: "settings",
  label: "Settings",
  icon: "Settings",
  href: "/settings/api-keys",
  gKey: ",",
};

export const SETTINGS_SECTIONS = [
  { key: "api-keys", label: "API Keys" },
  { key: "models", label: "Feature Models" },
] as const;

/** Keyboard shortcut registry. Wiring is finalized by A6. */
export interface ShortcutDef {
  keys: string;
  label: string;
  group: "Navigation" | "Findings" | "Actions" | "Global";
}

export const SHORTCUTS: ShortcutDef[] = [
  { keys: "⌘K", label: "Open command palette", group: "Global" },
  { keys: "?", label: "Show keyboard shortcuts", group: "Global" },
  { keys: "g p", label: "Go to Pull Requests", group: "Navigation" },
  { keys: "g s", label: "Go to Skills", group: "Navigation" },
  { keys: "g a", label: "Go to Agents", group: "Navigation" },
  { keys: "g c", label: "Go to Conventions", group: "Navigation" },
  { keys: "j / k", label: "Next / previous finding", group: "Findings" },
  { keys: "a", label: "Accept finding", group: "Findings" },
  { keys: "d", label: "Dismiss finding", group: "Findings" },
];

/** Resolve an :repoId-templated href against the active repo id. */
export function resolveHref(href: string, repoId: string | null | undefined): string {
  if (!href.includes(":repoId")) return href;
  return href.replace(":repoId", repoId ?? "_");
}
