/** Constants for the multi-agent results page. */

/** The Columns / Tabs switch, in display order; Columns is the default (S-10: not in the URL). */
export const VIEW_MODES = ["columns", "tabs"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];
