import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  EvalCaseMetrics as EvalCaseMetricsSchema,
  Finding as FindingSchema,
  FindingKind,
  type EvalCaseMetrics,
  type EvalCaseResult,
  type EvalCaseResultStatus,
  type EvalExpectationKind,
  type EvalMetrics,
  type EvalRun,
  type EvalRunConfig,
  type EvalSnapshotCase,
  type Finding,
  type UnifiedDiff,
} from '@devdigest/shared';
import type { ReviewInput } from '@devdigest/reviewer-core';
import type {
  EvalCaseRecord,
  EvalExpectationRecord,
  EvalRunRecord,
  EvalRunResultRecord,
} from '../_shared/records.js';
import { FULL_FILE_KINDS } from './constants.js';

/**
 * SPEC-03 — the pure core of the eval pipeline: the mechanical scorer (AC-22 – AC-26) and the
 * expectation validator (AC-8). No provider, network or database: `pnpm verify:l06` runs it bare.
 */

// ---------------------------------------------------------------- matching (AC-22, AC-23)

export interface LineRange {
  start: number;
  end: number;
}

/** What scoring needs of an expectation: its kind and location. */
export interface ScoringExpectation {
  kind: EvalExpectationKind;
  file: string;
  start_line: number;
  end_line: number;
}

/** Inclusive line ranges overlap when they share at least one line (touching ends count). */
export function rangesOverlap(a: LineRange, b: LineRange): boolean {
  const aLo = Math.min(a.start, a.end);
  const aHi = Math.max(a.start, a.end);
  const bLo = Math.min(b.start, b.end);
  const bHi = Math.max(b.start, b.end);
  return aLo <= bHi && bLo <= aHi;
}

/** AC-22: exactly the same path (string compare) and an overlapping line range. */
export function matches(
  finding: Pick<Finding, 'file' | 'start_line' | 'end_line'>,
  exp: Pick<ScoringExpectation, 'file' | 'start_line' | 'end_line'>,
): boolean {
  return (
    finding.file === exp.file &&
    rangesOverlap(
      { start: finding.start_line, end: finding.end_line },
      { start: exp.start_line, end: exp.end_line },
    )
  );
}

// ---------------------------------------------------------------- scoring (AC-24, AC-25)

export interface CaseScore {
  metrics: EvalCaseMetrics;
  /** Every `must_find` matched and no `must_not_flag` hit. */
  passed: boolean;
}

/**
 * Score one case from its snapshot expectations and the engine's kept / dropped findings. Only
 * kept findings can match; findings that match no expectation are ignored (AC-25, R18).
 */
export function scoreCase(
  expectations: readonly ScoringExpectation[],
  kept: readonly Pick<Finding, 'file' | 'start_line' | 'end_line'>[],
  dropped: readonly unknown[],
): CaseScore {
  let mustFindTotal = 0;
  let mustFindMatched = 0;
  let mustNotFlagTotal = 0;
  let mustNotFlagHit = 0;
  for (const exp of expectations) {
    const hit = kept.some((f) => matches(f, exp));
    if (exp.kind === 'must_find') {
      mustFindTotal++;
      if (hit) mustFindMatched++;
    } else {
      mustNotFlagTotal++;
      if (hit) mustNotFlagHit++;
    }
  }
  return {
    metrics: {
      must_find_total: mustFindTotal,
      must_find_matched: mustFindMatched,
      must_not_flag_total: mustNotFlagTotal,
      must_not_flag_hit: mustNotFlagHit,
      kept: kept.length,
      dropped: dropped.length,
    },
    passed: mustFindMatched === mustFindTotal && mustNotFlagHit === 0,
  };
}

/** What `aggregateRun` needs of a case result. */
export interface ScoredCase {
  status: EvalCaseResultStatus;
  metrics: EvalCaseMetrics;
  passed: boolean;
}

function ratio(num: number, den: number): number | null {
  return den === 0 ? null : num / den;
}

/**
 * AC-24 run metrics over the `scored` cases only (errored cases are counted, never scored):
 * recall = matched must_find ÷ must_find; precision = matched must_find ÷ (matched must_find +
 * hit must_not_flag); grounding = kept ÷ (kept + dropped); a zero denominator gives `null`.
 */
export function aggregateRun(results: readonly ScoredCase[]): EvalMetrics {
  let mustFindTotal = 0;
  let mustFindMatched = 0;
  let mustNotFlagHit = 0;
  let kept = 0;
  let dropped = 0;
  let passed = 0;
  let scored = 0;
  let errored = 0;
  for (const r of results) {
    if (r.status !== 'scored') {
      errored++;
      continue;
    }
    scored++;
    if (r.passed) passed++;
    mustFindTotal += r.metrics.must_find_total;
    mustFindMatched += r.metrics.must_find_matched;
    mustNotFlagHit += r.metrics.must_not_flag_hit;
    kept += r.metrics.kept;
    dropped += r.metrics.dropped;
  }
  return {
    recall: ratio(mustFindMatched, mustFindTotal),
    precision: ratio(mustFindMatched, mustFindMatched + mustNotFlagHit),
    grounding_pass_rate: ratio(kept, kept + dropped),
    invalid_citations: dropped,
    cases_passed: passed,
    cases_scored: scored,
    cases_errored: errored,
    cases_total: results.length,
  };
}

/** A run's cost: the sum of its case costs, `null` when any is unknown or there are none (EC-18). */
export function runCost(results: readonly { cost_usd: number | null }[]): number | null {
  if (results.length === 0) return null;
  let total = 0;
  for (const r of results) {
    if (r.cost_usd === null) return null;
    total += r.cost_usd;
  }
  return total;
}

// ---------------------------------------------------------------- validation (AC-8, R24)

export interface ExpectationLocation {
  file: string;
  start_line: number;
  end_line: number;
  /** The source finding's kind; a full-file kind only needs its file in the diff. */
  finding_kind: string | null;
}

/**
 * Whether `[start, end]` overlaps a new-side line of one of the file's hunks, the lines the
 * grounding gate uses. The cost depends on the diff, never on the size of the requested range.
 */
function overlapsHunk(file: UnifiedDiff['files'][number], start: number, end: number): boolean {
  for (const h of file.hunks) {
    if (h.newLineNumbers.length > 0) {
      if (h.newLineNumbers.some((n) => n >= start && n <= end)) return true;
    } else {
      const hunkEnd = h.newStart + Math.max(h.newLines, 1) - 1;
      if (rangesOverlap({ start, end }, { start: h.newStart, end: hunkEnd })) return true;
    }
  }
  return false;
}

/**
 * AC-8: `null` when the expectation fits the case's diff, else the reason. The file is compared
 * as a string with the diff's paths (never opened); start ≤ end; and, unless its kind is a
 * full-file kind (R24), the range must overlap a hunk's new-side lines.
 */
export function validateExpectation(diff: UnifiedDiff, exp: ExpectationLocation): string | null {
  if (exp.start_line > exp.end_line) {
    return `start_line ${exp.start_line} is greater than end_line ${exp.end_line}`;
  }
  const file = diff.files.find((f) => f.path === exp.file);
  if (!file) return `file '${exp.file}' is not in the case's diff`;
  if (exp.finding_kind && FULL_FILE_KINDS.has(exp.finding_kind)) return null;
  if (overlapsHunk(file, exp.start_line, exp.end_line)) return null;
  return `lines ${exp.start_line}-${exp.end_line} lie outside every hunk of '${exp.file}'`;
}

// ---------------------------------------------------------------- snapshot + naming

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** sha256 (hex) of the snapshot as JSON with sorted keys, so key order never changes it. */
export function snapshotHash(cases: unknown): string {
  return createHash('sha256').update(stableJson(cases)).digest('hex');
}

/** The suggested name of a new case: `owner/repo#482@abc1234` (sha cut to 7 chars). */
export function defaultCaseName(
  repoFullName: string,
  prNumber: number,
  headSha: string | null,
): string {
  const base = `${repoFullName}#${prNumber}`;
  return headSha ? `${base}@${headSha.slice(0, 7)}` : base;
}

// ---------------------------------------------------------------- run snapshot + engine input

/** A stored finding kind as the contract's `FindingKind` (unknown kinds read as `finding`). */
export function findingKindOf(kind: string | null | undefined): FindingKind {
  const parsed = FindingKind.safeParse(kind);
  return parsed.success ? parsed.data : 'finding';
}

/**
 * AC-13: the run's copy of the dataset — every case with at least one CONFIRMED expectation,
 * with its diff, description and confirmed expectations only (drafts are left out, R21).
 */
export function snapshotCases(
  rows: readonly { case: EvalCaseRecord; expectations: readonly EvalExpectationRecord[] }[],
): EvalSnapshotCase[] {
  const out: EvalSnapshotCase[] = [];
  for (const { case: c, expectations } of rows) {
    const confirmed = expectations.filter((e) => e.status === 'confirmed');
    if (confirmed.length === 0) continue;
    out.push({
      case_id: c.id,
      name: c.name,
      diff: c.inputDiff ?? '',
      pr_description: c.prDescription,
      expectations: confirmed.map((e) => ({
        id: e.id,
        kind: e.kind,
        file: e.file,
        start_line: e.startLine,
        end_line: e.endLine,
        title: e.title,
        finding_kind: findingKindOf(e.findingKind),
      })),
    });
  }
  return out;
}

/**
 * AC-15: the engine input of one eval case — the run's system prompt, model, strategy and skills
 * (link order), the case's diff snapshot and PR description. No callers, repo map, project
 * context (`specs`), memory or intent, so the same case gives the same prompt every run.
 */
export function evalReviewInput(
  config: EvalRunConfig,
  snapshotCase: Pick<EvalSnapshotCase, 'name' | 'pr_description'>,
  diff: UnifiedDiff,
): Omit<ReviewInput, 'llm'> {
  return {
    systemPrompt: config.system_prompt,
    model: config.model,
    strategy: config.strategy,
    diff,
    task: `Review the changes of eval case "${snapshotCase.name}".`,
    ...(config.skills.length > 0 ? { skills: config.skills } : {}),
    ...(snapshotCase.pr_description ? { prDescription: snapshotCase.pr_description } : {}),
  };
}

// ---------------------------------------------------------------- record → contract

/** A run's metrics once it finished with case results; `null` while queued / running. */
function runMetrics(r: EvalRunRecord): EvalMetrics | null {
  if (r.casesScored === null) return null;
  return {
    recall: r.recall,
    precision: r.precision,
    grounding_pass_rate: r.groundingPassRate,
    invalid_citations: r.invalidCitations ?? 0,
    cases_passed: r.casesPassed ?? 0,
    cases_scored: r.casesScored,
    cases_errored: r.casesErrored ?? 0,
    cases_total: r.caseCount,
  };
}

export function toEvalRun(r: EvalRunRecord, agentName: string): EvalRun {
  return {
    id: r.id,
    agent_id: r.agentId,
    agent_name: agentName,
    status: r.status,
    error: r.error,
    provider: r.provider,
    model: r.model,
    agent_version: r.agentVersion,
    dataset_version: r.datasetVersion,
    snapshot_hash: r.snapshotHash,
    case_count: r.caseCount,
    metrics: runMetrics(r),
    cost_usd: r.costUsd,
    duration_ms: r.durationMs,
    created_at: r.createdAt.toISOString(),
    finished_at: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

const StoredKept = z.array(FindingSchema);
const StoredDropped = z.array(z.object({ finding: FindingSchema, reason: z.string() }));
const ZERO_CASE_METRICS: EvalCaseMetrics = {
  must_find_total: 0,
  must_find_matched: 0,
  must_not_flag_total: 0,
  must_not_flag_hit: 0,
  kept: 0,
  dropped: 0,
};

/** A stored case result as the contract; jsonb that no longer parses reads as empty. */
export function toCaseResult(r: EvalRunResultRecord): EvalCaseResult {
  const kept = StoredKept.safeParse(r.kept);
  const dropped = StoredDropped.safeParse(r.dropped);
  const metrics = EvalCaseMetricsSchema.safeParse(r.metrics);
  return {
    case_id: r.caseId,
    case_name: r.caseName,
    status: r.status,
    error: r.error,
    kept: kept.success ? kept.data : [],
    dropped: dropped.success ? dropped.data : [],
    metrics: metrics.success ? metrics.data : ZERO_CASE_METRICS,
    passed: r.passed,
    cost_usd: r.costUsd,
    duration_ms: r.durationMs,
  };
}
