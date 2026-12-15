import { createHash } from 'node:crypto';
import { stringify as stringifyYaml } from 'yaml';
import {
  CiResultArtifact,
  type AgentManifestInput,
  type CiFailOn,
  type CiFile,
  type CiRunStatus,
} from '@devdigest/shared';
import type { AgentRecord } from '../_shared/records.js';
import { REASONS, WORKFLOW_PATH } from './constants.js';

/**
 * SPEC-04 — the pure core of Export to CI: bundle contents (manifest, memory, slugs, hash,
 * warnings) and ingest rules (status, artifact validation, attribution, URLs). No I/O.
 */

// ---------------------------------------------------------------- slugs (EC-2)

/**
 * A name as a path segment: lower-case `[a-z0-9-]`, accents folded, everything else (spaces,
 * dots, slashes, emoji) collapsed to `-`. Nothing usable left → `fallback`. The result never
 * contains `/` or `.`, so a path built from it stays inside `.devdigest/`.
 */
export function slugify(name: string, fallback: 'agent' | 'skill'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug.length > 0 ? slug : fallback;
}

/** `slugify` each name, then make duplicates unique with `-2`, `-3`, … in order (EC-2). */
export function uniqueSlugs(names: readonly string[], fallback: 'agent' | 'skill'): string[] {
  const bases = names.map((n) => slugify(n, fallback));
  // Reserve every bare slug first, so a suffix never takes a name that appears later as-is.
  const taken = new Set<string>();
  const out: string[] = [];
  bases.forEach((base, i) => {
    if (!taken.has(base) && bases.indexOf(base) === i) {
      taken.add(base);
      out.push(base);
      return;
    }
    let n = 2;
    while (taken.has(`${base}-${n}`) || (bases.includes(`${base}-${n}`) && bases.indexOf(`${base}-${n}`) > i)) {
      n++;
    }
    const slug = `${base}-${n}`;
    taken.add(slug);
    out.push(slug);
  });
  return out;
}

// ---------------------------------------------------------------- manifest + memory (AC-4, AC-7)

export type ManifestAgent = Pick<
  AgentRecord,
  'name' | 'provider' | 'model' | 'systemPrompt' | 'strategy' | 'ciFailOn'
>;

/** `.devdigest/agents/<slug>.yaml`: the agent as an `AgentManifest` the runner parses (AC-4). */
export function buildManifest(agent: ManifestAgent, skillSlugs: readonly string[]): string {
  const manifest: AgentManifestInput = {
    name: agent.name,
    provider: agent.provider,
    model: agent.model,
    system_prompt: agent.systemPrompt,
    skills: [...skillSlugs],
    strategy: agent.strategy,
    ci_fail_on: agent.ciFailOn,
  };
  return stringifyYaml(manifest, { lineWidth: 0 });
}

/** A `memory` row as it goes into `memory.jsonl` (no embedding, sources or confidence). */
export interface CiMemoryRow {
  id: string;
  scope: string;
  kind: string;
  content: string;
  createdAt: Date;
}

/** `.devdigest/memory.jsonl`: one JSON object per line, `''` when there are none (AC-7). */
export function buildMemoryJsonl(rows: readonly CiMemoryRow[]): string {
  if (rows.length === 0) return '';
  return (
    rows
      .map((r) =>
        JSON.stringify({
          id: r.id,
          scope: r.scope,
          kind: r.kind,
          content: r.content,
          created_at: r.createdAt.toISOString(),
        }),
      )
      .join('\n') + '\n'
  );
}

// ---------------------------------------------------------------- bundle hash + warnings

/**
 * sha256 over every bundle file except the workflow (which the user may edit), sorted by path.
 * A different hash at install time means the agent, its skills or memory changed since Preview.
 */
export function bundleHash(files: readonly Pick<CiFile, 'path' | 'contents' | 'size_bytes'>[]): string {
  const stable = files
    .filter((f) => f.path !== WORKFLOW_PATH)
    .map((f) => [f.path, f.contents, f.size_bytes] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}

/** CI always calls OpenRouter; say so when the agent is set to another provider (RV-9). */
export function providerWarnings(agent: Pick<AgentRecord, 'provider' | 'model'>): string[] {
  if (agent.provider === 'openrouter') return [];
  return [
    `CI calls OpenRouter with model "${agent.model}" (the agent uses ${agent.provider} locally); ` +
      'make sure the model id exists on OpenRouter.',
  ];
}

/**
 * EC-6: one workflow path per repository, so exporting replaces the workflow of every other
 * agent active there. Their installations are kept for history.
 */
export function replaceWarnings(repo: string, otherAgentNames: readonly string[]): string[] {
  if (otherAgentNames.length === 0) return [];
  const names = [...new Set(otherAgentNames)].map((n) => `"${n}"`).join(', ');
  return [
    `${repo} already runs ${names} in CI. Installing replaces devdigest-review.yml, so ` +
      `${otherAgentNames.length === 1 ? 'that agent stops' : 'those agents stop'} reviewing there; ` +
      'its past runs are kept.',
  ];
}

// ---------------------------------------------------------------- ingest (AC-29 – AC-31)

/** What the archive adapter found for `devdigest-result.json`. */
export interface ArchiveEntry {
  status: 'ok' | 'missing' | 'too_large';
  text?: string;
}

/** The result of reading a run's artifact. `expired` is decided before any download. */
export type ResultRead =
  | { status: 'ok'; artifact: CiResultArtifact }
  | { status: 'missing' }
  | { status: 'expired' }
  | { status: 'too_large' }
  | { status: 'invalid' };

/** Parse `devdigest-result.json` text with `CiResultArtifact` (AC-30). Never throws. */
export function readResult(entry: ArchiveEntry): ResultRead {
  if (entry.status === 'missing') return { status: 'missing' };
  if (entry.status === 'too_large') return { status: 'too_large' };
  let json: unknown;
  try {
    json = JSON.parse(entry.text ?? '');
  } catch {
    return { status: 'invalid' };
  }
  const parsed = CiResultArtifact.safeParse(json);
  return parsed.success ? { status: 'ok', artifact: parsed.data } : { status: 'invalid' };
}

export interface DerivedStatus {
  status: CiRunStatus;
  reason: string | null;
}

/**
 * AC-29: status from the run's conclusion and its artifact. `null` conclusion = in progress.
 * Any conclusion other than `success` (failure, cancelled, timed_out, …) counts as failure.
 * An oversized or invalid artifact fails the run whatever the conclusion (AC-30).
 */
export function deriveCiStatus(conclusion: string | null, result: ResultRead): DerivedStatus {
  if (conclusion === null) return { status: 'running', reason: null };
  switch (result.status) {
    case 'too_large':
    case 'invalid':
      return { status: 'failed', reason: REASONS.invalidResult };
    case 'expired':
      return { status: 'failed', reason: REASONS.expired };
    case 'missing':
      return { status: 'failed', reason: REASONS.noResult };
    case 'ok':
      if (conclusion !== 'success') return { status: 'failed', reason: REASONS.gateTriggered };
      return { status: result.artifact.findings_count === 0 ? 'no_findings' : 'succeeded', reason: null };
  }
}

/** AC-31: the artifact names another agent than the installation's manifest name. */
export function agentMismatch(artifact: Pick<CiResultArtifact, 'agent'>, manifestName: string): boolean {
  return artifact.agent !== manifestName;
}

/**
 * The gate's blocker count recomputed from the artifact's severity counts under the agent's
 * `ci_fail_on` (same ranks as reviewer-core `countBlockers`). Null when the counts it needs are
 * missing.
 */
export function artifactBlockers(
  artifact: Pick<CiResultArtifact, 'critical' | 'warning' | 'suggestion'>,
  failOn: CiFailOn,
): number | null {
  if (failOn === 'never') return 0;
  const parts: (number | null | undefined)[] =
    failOn === 'critical'
      ? [artifact.critical]
      : failOn === 'warning'
        ? [artifact.critical, artifact.warning]
        : [artifact.critical, artifact.warning, artifact.suggestion];
  if (parts.some((p) => p === null || p === undefined)) return null;
  return parts.reduce<number>((sum, p) => sum + (p ?? 0), 0);
}

/** Only `https://github.com/…` URLs are stored and linked; anything else becomes null. */
export function isGithubUrl(u: string | null | undefined): u is string {
  return typeof u === 'string' && u.startsWith('https://github.com/');
}
