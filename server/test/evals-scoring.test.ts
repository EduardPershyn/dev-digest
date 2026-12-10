import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { EvalCaseMetrics, Finding, LLMProvider } from '@devdigest/shared';
import { EvalCaseFromFindingInput, EvalExpectationPatch } from '@devdigest/shared';
import {
  aggregateRun,
  defaultCaseName,
  matches,
  rangesOverlap,
  runCost,
  scoreCase,
  snapshotHash,
  validateExpectation,
  type ScoredCase,
  type ScoringExpectation,
} from '../src/modules/evals/helpers.js';
import { FULL_FILE_KINDS } from '../src/modules/evals/constants.js';
import { parseUnifiedDiff } from '../src/platform/diff-parser.js';

/**
 * SPEC-03 — the pure eval scorer and validators (AC-8, AC-22 – AC-26). Part of `pnpm verify:l06`:
 * no provider, network, database or Docker.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

function finding(file: string, start: number, end: number, id = `${file}:${start}`): Finding {
  return {
    id,
    severity: 'WARNING',
    category: 'security',
    title: `finding ${id}`,
    file,
    start_line: start,
    end_line: end,
    rationale: 'why',
    confidence: 0.9,
  };
}

function dropped(file: string, start: number) {
  return { finding: finding(file, start, start), reason: 'ungrounded' };
}

function exp(
  kind: ScoringExpectation['kind'],
  file: string,
  start: number,
  end: number,
): ScoringExpectation {
  return { kind, file, start_line: start, end_line: end };
}

function scored(metrics: EvalCaseMetrics, passed: boolean): ScoredCase {
  return { status: 'scored', metrics, passed };
}

const ZERO: EvalCaseMetrics = {
  must_find_total: 0,
  must_find_matched: 0,
  must_not_flag_total: 0,
  must_not_flag_hit: 0,
  kept: 0,
  dropped: 0,
};

/** One file with one hunk covering new-side lines 10–14 (2 context, 2 added, 1 context). */
const DIFF = parseUnifiedDiff(
  [
    'diff --git a/src/config.ts b/src/config.ts',
    '--- a/src/config.ts',
    '+++ b/src/config.ts',
    '@@ -10,3 +10,5 @@',
    ' const a = 1;',
    ' const b = 2;',
    '+const SECRET = "sk-live";',
    '+const c = 3;',
    ' export {};',
  ].join('\n'),
);

describe('AC-22: must_find matches on same file + overlapping lines', () => {
  it.each([
    ['identical range', [10, 12], [10, 12], true],
    ['finding inside expectation', [10, 20], [12, 13], true],
    ['partial overlap', [10, 12], [12, 15], true],
    ['touching ranges (end = start)', [10, 12], [12, 12], true],
    ['touching on the other side', [12, 14], [8, 12], true],
    ['disjoint, adjacent lines', [10, 12], [13, 15], false],
    ['disjoint, far apart', [10, 12], [40, 41], false],
  ] as const)('AC-22: %s', (_label, a, b, expected) => {
    // Inclusive ends: ranges overlap when they share at least one line.
    expect(rangesOverlap({ start: a[0], end: a[1] }, { start: b[0], end: b[1] })).toBe(expected);
  });

  it('AC-22: same file + overlap → match; other file or disjoint range → no match', () => {
    const e = exp('must_find', 'src/config.ts', 12, 12);
    // Same path, line 12 is inside [10, 14] → the expectation is matched.
    expect(matches(finding('src/config.ts', 10, 14), e)).toBe(true);
    // A different file never matches, even on the same lines.
    expect(matches(finding('src/other.ts', 12, 12), e)).toBe(false);
    // Paths are compared as exact strings (no normalisation, Scoring limitation 5).
    expect(matches(finding('./src/config.ts', 12, 12), e)).toBe(false);
    // Same file but a disjoint range is no match.
    expect(matches(finding('src/config.ts', 13, 20), e)).toBe(false);
  });

  it('AC-22: scoreCase counts a must_find matched by one kept finding', () => {
    const result = scoreCase(
      [exp('must_find', 'src/config.ts', 12, 12), exp('must_find', 'src/db.ts', 5, 6)],
      [finding('src/config.ts', 11, 12)],
      [],
    );
    // Two must_find, only the config.ts one has an overlapping kept finding.
    expect(result.metrics.must_find_total).toBe(2);
    expect(result.metrics.must_find_matched).toBe(1);
    // A missed must_find makes the case fail.
    expect(result.passed).toBe(false);
  });

  it('AC-22: dropped (ungrounded) findings never match an expectation', () => {
    const result = scoreCase(
      [exp('must_find', 'src/config.ts', 12, 12)],
      [],
      [dropped('src/config.ts', 12)],
    );
    // Only kept findings count for matching; the dropped one at the right line is ignored.
    expect(result.metrics.must_find_matched).toBe(0);
    // It is still counted as a dropped finding for grounding.
    expect(result.metrics.dropped).toBe(1);
  });
});

describe('AC-23: must_not_flag is hit by a kept finding at its location', () => {
  it('AC-23: a kept finding overlapping a must_not_flag counts as a hit and fails the case', () => {
    const result = scoreCase(
      [exp('must_find', 'src/config.ts', 12, 12), exp('must_not_flag', 'src/config.ts', 14, 14)],
      [finding('src/config.ts', 12, 12), finding('src/config.ts', 13, 14)],
      [],
    );
    // The second finding overlaps line 14 → the must_not_flag is hit.
    expect(result.metrics.must_not_flag_total).toBe(1);
    expect(result.metrics.must_not_flag_hit).toBe(1);
    // A hit must_not_flag fails the case even though every must_find matched.
    expect(result.metrics.must_find_matched).toBe(1);
    expect(result.passed).toBe(false);
  });

  it('AC-23: a must_not_flag with no finding at its location is not hit and the case passes', () => {
    const result = scoreCase(
      [exp('must_not_flag', 'src/config.ts', 14, 14)],
      [finding('src/config.ts', 10, 11)],
      [],
    );
    // No kept finding touches line 14.
    expect(result.metrics.must_not_flag_hit).toBe(0);
    // No must_find to miss and no must_not_flag hit → passed.
    expect(result.passed).toBe(true);
  });
});

describe('AC-24: run metrics over scored cases', () => {
  it('AC-24: recall, precision, grounding pass rate, invalid citations and passed cases', () => {
    // Hand calculation:
    //   case A: 2 must_find, 2 matched, 0 mnf;          kept 3, dropped 1 → passed
    //   case B: 2 must_find, 1 matched, 1 mnf, 1 hit;   kept 2, dropped 0 → failed
    //   case C: 0 must_find, 2 mnf, 0 hit;              kept 0, dropped 1 → passed
    //   recall    = (2 + 1) / (2 + 2)                     = 0.75
    //   precision = 3 matched / (3 matched + 1 hit)       = 0.75
    //   grounding = kept 5 / (5 + dropped 2)              = 5/7
    const metrics = aggregateRun([
      scored({ ...ZERO, must_find_total: 2, must_find_matched: 2, kept: 3, dropped: 1 }, true),
      scored(
        {
          ...ZERO,
          must_find_total: 2,
          must_find_matched: 1,
          must_not_flag_total: 1,
          must_not_flag_hit: 1,
          kept: 2,
        },
        false,
      ),
      scored({ ...ZERO, must_not_flag_total: 2, dropped: 1 }, true),
    ]);
    // The four ratios follow the AC-24 formulas from the hand calculation above.
    expect(metrics.recall).toBeCloseTo(0.75, 10);
    expect(metrics.precision).toBeCloseTo(0.75, 10);
    expect(metrics.grounding_pass_rate).toBeCloseTo(5 / 7, 10);
    // Invalid citations = dropped findings over all scored cases.
    expect(metrics.invalid_citations).toBe(2);
    // Passed = cases with every must_find matched and no must_not_flag hit (A and C).
    expect(metrics.cases_passed).toBe(2);
    expect(metrics.cases_scored).toBe(3);
    expect(metrics.cases_errored).toBe(0);
    expect(metrics.cases_total).toBe(3);
  });

  it('AC-24: a must_not_flag hit lowers precision', () => {
    const clean = aggregateRun([
      scored({ ...ZERO, must_find_total: 2, must_find_matched: 2, must_not_flag_total: 1, kept: 2 }, true),
    ]);
    const hit = aggregateRun([
      scored(
        { ...ZERO, must_find_total: 2, must_find_matched: 2, must_not_flag_total: 1, must_not_flag_hit: 1, kept: 3 },
        false,
      ),
    ]);
    // Without a hit precision is 2 / (2 + 0) = 1.
    expect(clean.precision).toBe(1);
    // With one hit precision drops to 2 / (2 + 1).
    expect(hit.precision).toBeCloseTo(2 / 3, 10);
    // Recall is unaffected by must_not_flag.
    expect(hit.recall).toBe(1);
  });

  it('AC-24: a metric whose denominator is 0 is null', () => {
    // Only clean diffs (EC-15) and a model that returned nothing (EC-16).
    const metrics = aggregateRun([scored({ ...ZERO, must_not_flag_total: 1 }, true)]);
    // No must_find → recall has no denominator.
    expect(metrics.recall).toBeNull();
    // No matched must_find and no hit → precision has no denominator.
    expect(metrics.precision).toBeNull();
    // No findings at all → grounding pass rate is null and invalid citations 0.
    expect(metrics.grounding_pass_rate).toBeNull();
    expect(metrics.invalid_citations).toBe(0);
  });

  it('AC-24: errored cases are left out of every metric but counted', () => {
    const metrics = aggregateRun([
      scored({ ...ZERO, must_find_total: 1, must_find_matched: 1, kept: 1 }, true),
      { status: 'error', metrics: { ...ZERO, must_find_total: 5 }, passed: false },
    ]);
    // Recall uses only the scored case: 1 / 1.
    expect(metrics.recall).toBe(1);
    // The errored case is counted separately and not as scored or passed.
    expect(metrics.cases_scored).toBe(1);
    expect(metrics.cases_errored).toBe(1);
    expect(metrics.cases_passed).toBe(1);
    expect(metrics.cases_total).toBe(2);
  });

  it('AC-24: no results at all gives null ratios and zero counts', () => {
    const metrics = aggregateRun([]);
    // Every ratio has a zero denominator.
    expect(metrics).toEqual({
      recall: null,
      precision: null,
      grounding_pass_rate: null,
      invalid_citations: 0,
      cases_passed: 0,
      cases_scored: 0,
      cases_errored: 0,
      cases_total: 0,
    });
  });
});

describe('AC-25: unlabelled findings change no metric', () => {
  it('AC-25: an extra kept finding that matches no expectation leaves the case metrics unchanged', () => {
    const exps = [exp('must_find', 'src/config.ts', 12, 12), exp('must_not_flag', 'src/config.ts', 20, 20)];
    const base = scoreCase(exps, [finding('src/config.ts', 12, 12)], []);
    const extra = scoreCase(exps, [finding('src/config.ts', 12, 12), finding('src/unrelated.ts', 1, 3)], []);
    // Matching counts and the verdict are the same with and without the unlabelled finding.
    expect(extra.metrics.must_find_matched).toBe(base.metrics.must_find_matched);
    expect(extra.metrics.must_not_flag_hit).toBe(base.metrics.must_not_flag_hit);
    expect(extra.passed).toBe(base.passed);
    // Run recall and precision do not move either.
    const runBase = aggregateRun([{ status: 'scored', ...base }]);
    const runExtra = aggregateRun([{ status: 'scored', ...extra }]);
    expect(runExtra.recall).toBe(runBase.recall);
    expect(runExtra.precision).toBe(runBase.precision);
  });
});

describe('AC-26: scoring is pure (no provider, network or database)', () => {
  it('AC-26: scoreCase and aggregateRun run without ever calling a provider', () => {
    const boom = () => {
      throw new Error('LLM must not be called while scoring');
    };
    const provider: LLMProvider = {
      id: 'openai',
      listModels: vi.fn(boom),
      complete: vi.fn(boom),
      completeStructured: vi.fn(boom),
      embed: vi.fn(boom),
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(boom);

    const c = scoreCase([exp('must_find', 'src/config.ts', 12, 12)], [finding('src/config.ts', 12, 12)], []);
    const metrics = aggregateRun([{ status: 'scored', ...c }]);

    // Scoring produces its result with no provider in reach.
    expect(metrics.recall).toBe(1);
    // The throwing provider stub and fetch were never invoked.
    expect(provider.complete).not.toHaveBeenCalled();
    expect(provider.completeStructured).not.toHaveBeenCalled();
    expect(provider.embed).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('AC-26: the helpers module imports no adapter, database, SDK or network code', () => {
    const src = readFileSync(
      path.resolve(__dirname, '../src/modules/evals/helpers.ts'),
      'utf8',
    );
    const specifiers = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    // The domain file only depends on contracts, its own constants and node:crypto.
    expect(specifiers.filter((s) => /adapters|\/db\/|drizzle|openai|anthropic|\/llm|postgres|http/.test(s ?? ''))).toEqual([]);
  });
});

describe('AC-8: validateExpectation against the case diff', () => {
  it('AC-8: a range inside a hunk of a file in the diff is valid', () => {
    // Line 12 is an added line of the only hunk.
    expect(validateExpectation(DIFF, { file: 'src/config.ts', start_line: 12, end_line: 12, finding_kind: 'finding' })).toBeNull();
  });

  it('AC-8: a file that is not in the diff is rejected', () => {
    const reason = validateExpectation(DIFF, { file: 'src/missing.ts', start_line: 12, end_line: 12, finding_kind: 'finding' });
    // The reason names the file so the dialog can show it.
    expect(reason).toMatch(/src\/missing\.ts/);
    expect(reason).toMatch(/not in the case's diff/);
  });

  it('AC-8: a path-traversal file name is just a file not in the diff', () => {
    const reason = validateExpectation(DIFF, { file: '../../etc/passwd', start_line: 1, end_line: 1, finding_kind: 'finding' });
    // The path is compared as a string with the diff's paths and rejected.
    expect(reason).toMatch(/not in the case's diff/);
  });

  it('AC-8: start_line > end_line is rejected', () => {
    const reason = validateExpectation(DIFF, { file: 'src/config.ts', start_line: 13, end_line: 12, finding_kind: 'finding' });
    // The reason states the inverted range.
    expect(reason).toMatch(/start_line 13 is greater than end_line 12/);
  });

  it('AC-8: a range outside every hunk of the file is rejected', () => {
    const reason = validateExpectation(DIFF, { file: 'src/config.ts', start_line: 40, end_line: 42, finding_kind: 'finding' });
    // The reason names the lines and the file.
    expect(reason).toMatch(/40-42/);
    expect(reason).toMatch(/outside every hunk/);
  });

  it('AC-8: a wide line range is checked against the hunks, not line by line', () => {
    const spy = vi.spyOn(Set.prototype, 'has');
    const reason = validateExpectation(DIFF, {
      file: 'src/config.ts',
      start_line: 40,
      end_line: 1_000_000,
      finding_kind: 'finding',
    });
    const lookups = spy.mock.calls.length;
    spy.mockRestore();
    // A range far past the hunks is still rejected as outside every hunk…
    expect(reason).toMatch(/outside every hunk/);
    // …without one membership lookup per requested line (cost depends on the diff, not the input).
    expect(lookups).toBeLessThan(100);
  });

  it('AC-8: an unbounded range still validates against the hunks', () => {
    // A range far past the hunks is rejected, one that starts inside a hunk is valid.
    expect(
      validateExpectation(DIFF, { file: 'src/config.ts', start_line: 40, end_line: 1e15, finding_kind: 'finding' }),
    ).toMatch(/outside every hunk/);
    expect(
      validateExpectation(DIFF, { file: 'src/config.ts', start_line: 12, end_line: 1e15, finding_kind: 'finding' }),
    ).toBeNull();
  });

  it('AC-8: the save and patch bodies reject line numbers above 1,000,000', () => {
    const base = { kind: 'must_find', file: 'src/config.ts', start_line: 1, title: 't' } as const;
    // An absurd end line never reaches the validator or the integer column.
    expect(EvalCaseFromFindingInput.safeParse({ ...base, end_line: 3_000_000_000 }).success).toBe(false);
    expect(EvalExpectationPatch.safeParse({ end_line: 1_000_001 }).success).toBe(false);
    // The largest allowed line is still accepted.
    expect(EvalCaseFromFindingInput.safeParse({ ...base, end_line: 1_000_000 }).success).toBe(true);
  });

  it('AC-8: a range touching the hunk edge is valid', () => {
    // Line 14 is the last covered context line; 14–30 overlaps it.
    expect(validateExpectation(DIFF, { file: 'src/config.ts', start_line: 14, end_line: 30, finding_kind: null })).toBeNull();
  });

  it.each([...FULL_FILE_KINDS])('AC-8: a %s expectation with lines outside the hunks is accepted', (kind) => {
    // Full-file kinds only need their file in the diff (R24), like the grounding gate.
    expect(validateExpectation(DIFF, { file: 'src/config.ts', start_line: 90, end_line: 95, finding_kind: kind })).toBeNull();
  });

  it('AC-8: a full-file kind still needs its file in the diff', () => {
    const reason = validateExpectation(DIFF, { file: 'src/missing.ts', start_line: 1, end_line: 1, finding_kind: 'secret_leak' });
    // The exemption covers the line range only, not the file.
    expect(reason).toMatch(/not in the case's diff/);
  });
});

describe('runCost', () => {
  it('sums case costs when every case is priced', () => {
    // 0.01 + 0.02 = 0.03.
    expect(runCost([{ cost_usd: 0.01 }, { cost_usd: 0.02 }])).toBeCloseTo(0.03, 10);
  });

  it('is null when any case cost is unknown (EC-18)', () => {
    // One unpriced case makes the run cost unknown.
    expect(runCost([{ cost_usd: 0.01 }, { cost_usd: null }])).toBeNull();
  });

  it('is null with no case results', () => {
    // A run that never reviewed a case has no cost.
    expect(runCost([])).toBeNull();
  });
});

describe('snapshotHash', () => {
  it('is stable under key order', () => {
    const a = [{ case_id: 'c1', name: 'n', diff: 'd', pr_description: null, expectations: [] }];
    const b = [{ expectations: [], pr_description: null, diff: 'd', name: 'n', case_id: 'c1' }];
    // Same content, different key order → same hash.
    expect(snapshotHash(a)).toBe(snapshotHash(b));
    // A sha256 hex digest.
    expect(snapshotHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the content changes', () => {
    const a = [{ case_id: 'c1', name: 'n', diff: 'd', pr_description: null, expectations: [] }];
    const b = [{ case_id: 'c1', name: 'n', diff: 'd2', pr_description: null, expectations: [] }];
    // One changed diff character gives a different hash.
    expect(snapshotHash(a)).not.toBe(snapshotHash(b));
  });
});

describe('defaultCaseName', () => {
  it('is owner/repo#number@short-sha', () => {
    // The head sha is cut to 7 characters.
    expect(defaultCaseName('acme/payments-api', 482, 'abc1234def5678')).toBe('acme/payments-api#482@abc1234');
  });

  it('leaves out the sha when there is none', () => {
    // No head commit → just repo and number.
    expect(defaultCaseName('acme/payments-api', 482, null)).toBe('acme/payments-api#482');
  });
});
