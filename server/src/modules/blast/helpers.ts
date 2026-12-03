import type { BlastRadius, DownstreamImpact } from '@devdigest/shared';
import type { BlastResult } from '../repo-intel/types.js';
import { ROLE_RULES } from '../smart-diff/constants.js';

/** M4 — Blast Radius domain rules (pure; no I/O). Spec: specs/M4-blast-radius.md. */

const TEST_FILE_PATTERNS = ROLE_RULES.filter((r) => r.role === 'tests').flatMap((r) => r.patterns);

function isTestFile(path: string): boolean {
  return TEST_FILE_PATTERNS.some((re) => re.test(path));
}

/**
 * Flat facade callers → one group per changed symbol that has callers. Groups keep the order of the
 * rank-sorted callers, so the most important symbol comes first. A caller in a file that declares
 * the symbol is dropped; a test file is a caller but contributes no endpoints or crons.
 */
export function toBlastRadius(result: BlastResult): BlastRadius {
  const declaringFiles = new Map<string, Set<string>>();
  for (const s of result.changedSymbols) {
    const files = declaringFiles.get(s.name);
    if (files) files.add(s.file);
    else declaringFiles.set(s.name, new Set([s.file]));
  }

  const groups = new Map<string, DownstreamImpact>();
  for (const c of result.callers) {
    if (declaringFiles.get(c.viaSymbol)?.has(c.file)) continue;
    let group = groups.get(c.viaSymbol);
    if (!group) {
      group = { symbol: c.viaSymbol, callers: [], endpoints_affected: [], crons_affected: [] };
      groups.set(c.viaSymbol, group);
    }
    group.callers.push({ name: c.symbol, file: c.file, line: c.line });
  }

  for (const group of groups.values()) {
    const facts = group.callers
      .filter((c) => !isTestFile(c.file))
      .flatMap((c) => result.factsByFile?.[c.file] ?? []);
    group.endpoints_affected = [...new Set(facts.flatMap((f) => f.endpoints))];
    group.crons_affected = [...new Set(facts.flatMap((f) => f.crons))];
  }

  const downstream = [...groups.values()];
  return {
    changed_symbols: result.changedSymbols.map(({ name, file, kind }) => ({ name, file, kind })),
    downstream,
    summary: summarize(result.changedSymbols.length, downstream),
  };
}

/** Map of a PR whose files were never stored. */
export function emptyBlastRadius(): BlastRadius {
  return {
    changed_symbols: [],
    downstream: [],
    summary: 'No changed files are stored for this pull request yet',
  };
}

/** Number of caller rows listed in the map. */
export function countCallers(downstream: readonly DownstreamImpact[]): number {
  return downstream.reduce((n, d) => n + d.callers.length, 0);
}

function summarize(symbols: number, downstream: readonly DownstreamImpact[]): string {
  const endpoints = new Set(downstream.flatMap((d) => d.endpoints_affected)).size;
  const crons = new Set(downstream.flatMap((d) => d.crons_affected)).size;
  return [
    plural(symbols, 'changed symbol'),
    plural(countCallers(downstream), 'caller'),
    plural(endpoints, 'endpoint'),
    plural(crons, 'cron'),
  ].join(' · ');
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
