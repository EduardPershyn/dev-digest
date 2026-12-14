import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  EvalCaseDetail,
  EvalCaseFromFindingInput,
  EvalCaseList,
  EvalCasePatch,
  EvalCaseResult,
  EvalCaseSaveResult,
  EvalCaseSummary,
  EvalCaseTarget,
  EvalExpectation,
  EvalExpectationPatch,
  EvalMetrics,
  EvalRun,
  EvalRunConfig,
  EvalRunDetail,
  EvalSnapshotCase,
} from '@devdigest/shared';

/**
 * SPEC-03 AC-35 — the eval contracts exist twice (server and client `@devdigest/shared` copies)
 * and must stay byte-identical. The fixtures below are parsed with the server copy; byte
 * identity makes that a parse with the client copy too (the server CI lane installs no client
 * dependencies, so the client copy can't be imported here).
 */

const repoRoot = path.resolve(__dirname, '..', '..');
const SERVER_COPY = path.join(repoRoot, 'server/src/vendor/shared/contracts/evals.ts');
const CLIENT_COPY = path.join(repoRoot, 'client/src/vendor/shared/contracts/evals.ts');

const finding = {
  id: 'f1',
  severity: 'CRITICAL',
  category: 'security',
  title: 'Hard-coded secret',
  file: 'src/config.ts',
  start_line: 3,
  end_line: 3,
  rationale: 'r',
  confidence: 0.9,
};

const expectation = {
  id: 'e1',
  case_id: 'c1',
  kind: 'must_find',
  status: 'confirmed',
  file: 'src/config.ts',
  start_line: 3,
  end_line: 4,
  title: 'Hard-coded secret',
  severity: 'CRITICAL',
  finding_kind: 'secret_leak',
  source: 'finding',
  source_finding_id: null,
};

const summary = {
  id: 'c1',
  agent_id: 'a1',
  name: 'acme/api#482@abc1234',
  source_pr: { id: null, number: 482, repo_full_name: 'acme/api' },
  head_sha: 'abc1234',
  must_find_count: 1,
  must_not_flag_count: 0,
  has_draft: false,
  created_at: '2026-12-10T00:00:00Z',
};

const detail = { ...summary, diff: 'diff --git a/x b/x', pr_description: null, expectations: [expectation] };

const metrics = {
  recall: 0.5,
  precision: null,
  grounding_pass_rate: 1,
  invalid_citations: 0,
  cases_passed: 1,
  cases_scored: 2,
  cases_errored: 1,
  cases_total: 3,
};

const run = {
  id: 'r1',
  agent_id: 'a1',
  agent_name: 'Security Reviewer',
  status: 'queued',
  error: null,
  provider: 'openrouter',
  model: 'm',
  agent_version: 2,
  dataset_version: 5,
  snapshot_hash: 'h',
  case_count: 3,
  metrics: null,
  cost_usd: null,
  duration_ms: null,
  created_at: '2026-12-10T00:00:00Z',
  finished_at: null,
};

const caseResult = {
  case_id: 'c1',
  case_name: 'n',
  status: 'scored',
  error: null,
  kept: [finding],
  dropped: [{ finding, reason: 'line outside diff' }],
  metrics: {
    must_find_total: 1,
    must_find_matched: 1,
    must_not_flag_total: 0,
    must_not_flag_hit: 0,
    kept: 1,
    dropped: 1,
  },
  passed: true,
  cost_usd: 0.001,
  duration_ms: 1200,
};

describe('SPEC-03 eval contracts', () => {
  it('AC-35: the server and client copies of contracts/evals.ts are byte-identical', () => {
    const server = readFileSync(SERVER_COPY, 'utf8');
    const client = readFileSync(CLIENT_COPY, 'utf8');
    // Any one-character difference between the two copies fails the check.
    expect(client).toBe(server);
  });

  it('AC-35: one fixture of each eval contract parses', () => {
    // Every API shape of the eval pipeline accepts a well-formed value.
    expect(() => EvalExpectation.parse(expectation)).not.toThrow();
    expect(() => EvalCaseSummary.parse(summary)).not.toThrow();
    expect(() => EvalCaseDetail.parse(detail)).not.toThrow();
    expect(() =>
      EvalCaseList.parse({ dataset_version: 5, runnable_cases: 1, cases: [summary] }),
    ).not.toThrow();
    expect(() =>
      EvalCaseTarget.parse({
        finding_id: 'f1',
        existing_case: null,
        suggested_name: 'acme/api#482@abc1234',
        already_in: null,
      }),
    ).not.toThrow();
    expect(() =>
      EvalCaseFromFindingInput.parse({
        kind: 'must_not_flag',
        file: 'src/a.ts',
        start_line: 1,
        end_line: 2,
        title: 't',
        case_name: '  my case  ',
      }),
    ).not.toThrow();
    expect(() => EvalCasePatch.parse({ name: 'renamed' })).not.toThrow();
    expect(() => EvalExpectationPatch.parse({ title: 'new title' })).not.toThrow();
    expect(() =>
      EvalCaseSaveResult.parse({ case: detail, expectation_id: 'e1', dataset_version: 6 }),
    ).not.toThrow();
    expect(() => EvalMetrics.parse(metrics)).not.toThrow();
    expect(() =>
      EvalRunConfig.parse({
        provider: 'openrouter',
        model: 'm',
        system_prompt: 's',
        strategy: 'single-pass',
        agent_version: 2,
        skills: [
          {
            id: 's1',
            name: 'sec',
            version: 1,
            type: 'security',
            source: 'manual',
            description: 'd',
            body: 'b',
          },
        ],
      }),
    ).not.toThrow();
    expect(() =>
      EvalSnapshotCase.parse({
        case_id: 'c1',
        name: 'n',
        diff: 'd',
        pr_description: null,
        expectations: [
          {
            id: 'e1',
            kind: 'must_find',
            file: 'src/config.ts',
            start_line: 3,
            end_line: 4,
            title: 't',
            finding_kind: 'finding',
          },
        ],
      }),
    ).not.toThrow();
    expect(() => EvalRun.parse(run)).not.toThrow();
    expect(() => EvalCaseResult.parse(caseResult)).not.toThrow();
    expect(() =>
      EvalRunDetail.parse({ ...run, status: 'done', metrics, results: [caseResult] }),
    ).not.toThrow();
  });

  it('AC-35: the save body trims the case name and rejects start > end, empty or long values', () => {
    const base = { kind: 'must_find', file: 'src/a.ts', start_line: 1, end_line: 2, title: 't' };
    // The case name is trimmed before it is stored.
    expect(EvalCaseFromFindingInput.parse({ ...base, case_name: '  x  ' }).case_name).toBe('x');
    // start_line after end_line is a validation error on end_line.
    const reversed = EvalCaseFromFindingInput.safeParse({ ...base, start_line: 5, end_line: 2 });
    expect(reversed.success).toBe(false);
    expect(reversed.error?.issues[0]?.path).toEqual(['end_line']);
    // A blank case name, a title over 300 chars and line 0 are rejected.
    expect(EvalCaseFromFindingInput.safeParse({ ...base, case_name: '   ' }).success).toBe(false);
    expect(EvalCaseFromFindingInput.safeParse({ ...base, title: 'x'.repeat(301) }).success).toBe(
      false,
    );
    expect(EvalCaseFromFindingInput.safeParse({ ...base, start_line: 0 }).success).toBe(false);
    // Renaming to a blank name is rejected (AC-12 empty name).
    expect(EvalCasePatch.safeParse({ name: '  ' }).success).toBe(false);
  });
});
