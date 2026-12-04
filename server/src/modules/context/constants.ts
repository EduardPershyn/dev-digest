/**
 * M5 — Project Context limits (specs/M5-project-context.md). Domain ring.
 */

/** Upper bound on listed documents and on attached paths per owner and repository (AC-3). */
export { MAX_CONTEXT_DOCS } from '@devdigest/shared';

/** Path segments never walked, listed or read, whatever the globs say (AC-3, EC-8). */
export const EXCLUDED_SEGMENTS: readonly string[] = ['node_modules', '.git'];

/** Folder names that give a document its type; the nearest one wins (EC-11). */
export const CONTEXT_TYPE_FOLDERS = ['specs', 'docs', 'insights'] as const;

/** Bound on the in-memory token-count cache (entries), so it can't grow without limit. */
export const TOKEN_CACHE_MAX_ENTRIES = 5000;
