/** PR page URL rules (pure). The page keeps its tab and focus target in the query. */

/** `base` with `search` after `updates` (a null value deletes the key). */
export function prPageUrl(base: string, search: string, updates: Record<string, string | null>): string {
  const sp = new URLSearchParams(search);
  for (const [key, val] of Object.entries(updates)) {
    if (val == null) sp.delete(key);
    else sp.set(key, val);
  }
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}

/** The query that opens `path` (and `line`) on Files changed (AC-7). */
export function openFileParams(path: string, line: number | null): Record<string, string | null> {
  return { tab: "diff", file: path, line: line != null && line > 0 ? String(line) : null };
}

/** A `line` query value as a positive integer, else null. */
export function parseFocusLine(raw: string | null): number | null {
  if (raw == null || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}
