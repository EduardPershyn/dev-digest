/**
 * M5 — PR Brief limits and model-call settings (specs/M5-pr-brief.md). Domain ring.
 */

/** Model input budget: system + user messages, counted with the TokenCounter (cl100k). */
export const BRIEF_INPUT_BUDGET = 8_000;

/** ONE `completeStructured` call; its single schema-repair re-prompt belongs to it. */
export const BRIEF_SCHEMA_NAME = 'PrBriefOutput';
export const BRIEF_TEMPERATURE = 0;
export const BRIEF_TIMEOUT_MS = 60_000;
export const BRIEF_MAX_RETRIES = 1;

/** Prompt template (src/prompts). */
export const SYSTEM_PROMPT_TEMPLATE = 'brief.system.md';

/** Input caps applied before the budget. */
export const MAX_TITLE_CHARS = 300;
export const MAX_ISSUE_TITLE_CHARS = 200;
export const MAX_HEADERS_PER_FILE = 5;
export const MAX_HEADER_CHARS = 160;

/** Appended to a source cut to fit the budget. */
export const TRUNCATION_MARK = '\n[… truncated to fit the input budget]';
