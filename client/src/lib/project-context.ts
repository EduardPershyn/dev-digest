/* project-context.ts — pure rules for the M5 Context tabs (agent and skill):
   which rows show, in what order, what a filter keeps, and what the selection
   costs. No React, no fetch [L1]. specs/M5-project-context.md. */
import type { ContextDoc, ContextDocType } from "@devdigest/shared";
import { moveItem } from "./skills";

/** One row of a Context tab: a discovered document, or an attached path that is gone. */
export interface ContextRow {
  path: string;
  name: string;
  folder: string;
  /** null for a missing row (the path is no longer in the document list). */
  type: ContextDocType | null;
  tokens: number;
  attached: boolean;
  missing: boolean;
}

/** Basename and dirname of a repo-relative path; the folder is `''` at the root. */
export function splitPath(path: string): { name: string; folder: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, folder: "" } : { name: path.slice(i + 1), folder: path.slice(0, i) };
}

/**
 * Attached rows first, in their saved order — a path not in `docs` becomes a
 * ticked `missing` row (AC-25) — then every other document alphabetically.
 */
export function buildContextRows(attached: readonly string[], docs: readonly ContextDoc[]): ContextRow[] {
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const taken = new Set(attached);
  const head = attached.map((path): ContextRow => {
    const d = byPath.get(path);
    return d
      ? { path, name: d.name, folder: d.folder, type: d.type, tokens: d.tokens, attached: true, missing: false }
      : { path, ...splitPath(path), type: null, tokens: 0, attached: true, missing: true };
  });
  const tail = docs
    .filter((d) => !taken.has(d.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((d): ContextRow => ({
      path: d.path,
      name: d.name,
      folder: d.folder,
      type: d.type,
      tokens: d.tokens,
      attached: false,
      missing: false,
    }));
  return [...head, ...tail];
}

/** Rows whose full path contains `query`, ignoring case (AC-6). An empty query returns `rows`. */
export function filterContextRows(rows: ContextRow[], query: string): ContextRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => r.path.toLowerCase().includes(q));
}

/** Token total of the attached rows — what the selection adds to every prompt (AC-9). */
export function sumTokens(rows: readonly ContextRow[]): number {
  return rows.reduce((n, r) => (r.attached ? n + r.tokens : n), 0);
}

/** The attached paths, in order (what a save sends). */
export function attachedPaths(rows: readonly ContextRow[]): string[] {
  return rows.filter((r) => r.attached).map((r) => r.path);
}

/** Tick appends the path at the end; untick removes it. */
export function toggleAttached(paths: readonly string[], path: string, on: boolean): string[] {
  if (on) return paths.includes(path) ? paths.slice() : [...paths, path];
  return paths.filter((p) => p !== path);
}

/** Move the attached path at `from` to `to`. */
export function moveAttached(paths: readonly string[], from: number, to: number): string[] {
  return moveItem(paths, from, to);
}
