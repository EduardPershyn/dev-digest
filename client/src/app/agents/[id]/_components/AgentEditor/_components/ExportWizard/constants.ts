import type { CiPostAs, CiTarget, CiTrigger } from "@devdigest/shared";

/** Wizard steps, in order; labels resolve under `ci.exportWizard.steps` (AC-1). */
export const STEP_KEYS = ["target", "preview", "configure", "install"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** Index of each step in `STEP_KEYS`. */
export const STEP = { target: 0, preview: 1, configure: 2, install: 3 } as const;

/** CI targets; only GitHub Actions has a generator (AC-2). */
export const TARGETS: readonly { key: CiTarget; available: boolean }[] = [
  { key: "gha", available: true },
  { key: "circle", available: false },
  { key: "jenkins", available: false },
  { key: "cli", available: false },
];

/** `pull_request` event types offered in Configure; `reopened` is off by default (G-2). */
export const TRIGGERS: readonly CiTrigger[] = ["opened", "synchronize", "reopened"];
export const DEFAULT_TRIGGERS: readonly CiTrigger[] = ["opened", "synchronize"];

/** Publishing methods, default first (AC-14); labels under `ci.exportWizard.postAs`. */
export const POST_AS: readonly { key: CiPostAs; labelKey: string }[] = [
  { key: "github_review", labelKey: "githubReview" },
  { key: "pr_comment", labelKey: "prComment" },
  { key: "none", labelKey: "none" },
];

/** What can take focus inside the dialog (NFR-4 focus trap). */
export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const MODAL_WIDTH = 960;
