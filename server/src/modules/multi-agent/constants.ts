/**
 * SPEC-04 — multi-agent review constants (domain ring).
 */

/**
 * Two findings of different agents have a "similar meaning" when they share the category or at
 * least this share of the shorter title's normalized words (spec R4, Q-2).
 */
export const TITLE_OVERLAP_MIN = 0.5;
