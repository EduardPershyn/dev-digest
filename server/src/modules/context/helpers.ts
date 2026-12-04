import picomatch from 'picomatch';
import type { ContextDocType } from '@devdigest/shared';
import { CONTEXT_TYPE_FOLDERS, EXCLUDED_SEGMENTS } from './constants.js';

/**
 * M5 — Project Context domain rules (pure; no I/O). Spec: specs/M5-project-context.md.
 */

const matcherCache = new Map<string, (path: string) => boolean>();

function matcherFor(globs: readonly string[]): (path: string) => boolean {
  const key = globs.join('\0');
  let m = matcherCache.get(key);
  if (!m) {
    // dot: true so `.devdigest/specs/**` matches (G-6).
    m = picomatch([...globs], { dot: true });
    matcherCache.set(key, m);
  }
  return m;
}

/** Repo-relative path split into segments; null when it is not a plain relative path. */
function segmentsOf(path: string): string[] | null {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return null;
  const segs = path.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
  return segs;
}

/** True when a path sits under an excluded folder (`node_modules`, `.git`). */
export function hasExcludedSegment(path: string): boolean {
  return path.split('/').some((s) => EXCLUDED_SEGMENTS.includes(s));
}

/**
 * Whether a repo-relative path is a Project Context document: a plain relative
 * path, with no excluded segment, matched by one of the globs (dot-folders
 * included). Used at discovery AND again at run time (AC-3, EC-8).
 */
export function matchesContext(path: string, globs: readonly string[]): boolean {
  if (globs.length === 0 || segmentsOf(path) === null) return false;
  if (hasExcludedSegment(path)) return false;
  return matcherFor(globs)(path);
}

/** The nearest enclosing `specs|docs|insights` folder, else `'docs'` (EC-11). */
export function docType(path: string): ContextDocType {
  const dirs = path.split('/').slice(0, -1);
  for (let i = dirs.length - 1; i >= 0; i--) {
    const d = dirs[i] as (typeof CONTEXT_TYPE_FOLDERS)[number];
    if ((CONTEXT_TYPE_FOLDERS as readonly string[]).includes(d)) return d;
  }
  return 'docs';
}

/** `name` = basename, `folder` = dirname (`''` at the root). */
export function splitDocPath(path: string): { name: string; folder: string } {
  const i = path.lastIndexOf('/');
  return i < 0 ? { name: path, folder: '' } : { name: path.slice(i + 1), folder: path.slice(0, i) };
}

/** One resolved path and where it came from (`'agent'` or the skill's name). */
export interface MergedContextPath {
  path: string;
  source: string;
}

/**
 * The run's documents: the agent's own paths in order, then each skill's in
 * skill order; a path appears once, at its first position (AC-12, EC-5).
 */
export function mergeContextPaths(
  agentPaths: readonly string[],
  skills: readonly { name: string; paths: readonly string[] }[],
): MergedContextPath[] {
  const seen = new Set<string>();
  const out: MergedContextPath[] = [];
  const add = (path: string, source: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    out.push({ path, source });
  };
  for (const p of agentPaths) add(p, 'agent');
  for (const s of skills) for (const p of s.paths) add(p, s.name);
  return out;
}

/** An owner (agent or skill) that has a path attached, as the usage query returns it. */
export interface ContextUsageRow {
  path: string;
  id: string;
  name: string;
}

export interface UsedBy {
  agents: { id: string; name: string }[];
  skills: { id: string; name: string }[];
}

/**
 * Group usage rows by path, each owner once per path (G-8: an agent attached
 * directly and through a skill is counted once). Owners sorted by name.
 */
export function groupUsage(agents: readonly ContextUsageRow[], skills: readonly ContextUsageRow[]) {
  const byPath = new Map<string, UsedBy>();
  const entry = (path: string) => {
    let e = byPath.get(path);
    if (!e) {
      e = { agents: [], skills: [] };
      byPath.set(path, e);
    }
    return e;
  };
  const push = (list: { id: string; name: string }[], row: ContextUsageRow) => {
    if (!list.some((o) => o.id === row.id)) list.push({ id: row.id, name: row.name });
  };
  for (const r of agents) push(entry(r.path).agents, r);
  for (const r of skills) push(entry(r.path).skills, r);
  for (const e of byPath.values()) {
    e.agents.sort((a, b) => a.name.localeCompare(b.name));
    e.skills.sort((a, b) => a.name.localeCompare(b.name));
  }
  return byPath;
}
