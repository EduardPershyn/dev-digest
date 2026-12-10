import { describe, it, expect } from 'vitest';
import {
  Review,
  Finding,
  Intent,
  BlastRadius,
  Risks,
  PrHistory,
  SmartDiff,
  SmartDiffRole,
  Conformance,
  Onboarding,
  EvalRun,
  MemoryItem,
  RunTrace,
  Settings,
  Repo,
  PrDetail,
  IntentClassification,
  PrIntentRecord,
  PrIntentResponse,
  ContextAttachmentsInput,
  PrBrief,
  PrBriefResponse,
  BriefModelOutput,
} from '@devdigest/shared';
import { SEED_PR_BRIEF } from '../src/db/seed-brief.js';

/**
 * Contract tests — parse/round-trip the fixtures from data.jsx/data2.jsx
 * so feature agents can rely on the schemas matching the prototype data.
 */
describe('AI contracts parse fixtures', () => {
  it('Review + Finding (data.jsx VERDICT/FINDINGS)', () => {
    const review = Review.parse({
      verdict: 'request_changes',
      summary: 'Two blockers before merge.',
      score: 61,
      findings: [
        {
          id: 'f1',
          severity: 'CRITICAL',
          category: 'security',
          title: 'Hardcoded Stripe secret key in commit',
          file: 'src/config.ts',
          start_line: 12,
          end_line: 12,
          rationale: 'Line 12 contains a literal `sk_live_` Stripe key.',
          suggestion: 'Move to env and rotate.',
          confidence: 0.98,
          kind: 'secret_leak',
        },
      ],
    });
    expect(review.findings).toHaveLength(1);
    expect(review.score).toBe(61);
  });

  it('lethal-trifecta Finding variant', () => {
    const f = Finding.parse({
      id: 'f2',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Lethal trifecta',
      file: 'src/api/public/webhooks.ts',
      start_line: 61,
      end_line: 74,
      rationale: 'all three legs present',
      confidence: 0.79,
      kind: 'lethal_trifecta',
      trifecta_components: ['private_data_access', 'untrusted_input', 'exfil_path'],
      evidence: [{ component: 'untrusted_input', file: 'src/api/public/webhooks.ts', line: 61 }],
    });
    expect(f.trifecta_components).toContain('exfil_path');
  });

  it('Intent / BlastRadius / Risks / PrHistory', () => {
    expect(() =>
      Intent.parse({ summary: 'x', in_scope: ['a'], out_of_scope: ['b'] }),
    ).not.toThrow();
    expect(() =>
      BlastRadius.parse({
        changed_symbols: [{ name: 'rateLimit', file: 'a.ts', kind: 'function' }],
        downstream: [
          {
            symbol: 'rateLimit',
            callers: [{ name: 'publicRouter', file: 'b.ts', line: 23 }],
            endpoints_affected: ['GET /x'],
            crons_affected: ['c'],
          },
        ],
        summary: 's',
      }),
    ).not.toThrow();
    expect(() =>
      Risks.parse({
        risks: [{ kind: 'security', title: 't', explanation: 'e', severity: 'high', file_refs: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      PrHistory.parse({
        history: [
          {
            pr_number: 401,
            title: 't',
            merged_at: '2026-03-18',
            author: 'a',
            files_overlap: [],
            notes: 'n',
          },
        ],
      }),
    ).not.toThrow();
  });

  it('SmartDiff (data.jsx DIFF)', () => {
    const d = SmartDiff.parse({
      groups: [
        {
          role: 'core',
          files: [{ path: 'a.ts', additions: 84, deletions: 0, finding_lines: [28, 52] }],
        },
      ],
      split_suggestion: { too_big: false, total_lines: 285, proposed_splits: [] },
    });
    expect(d.groups[0]!.role).toBe('core');
  });

  it('SmartDiff roles: tests and docs groups parse, enum is the 5-role display order (M3)', () => {
    expect(SmartDiffRole.options).toEqual(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
    const d = SmartDiff.parse({
      groups: [
        { role: 'tests', files: [{ path: 'a.test.ts', additions: 3, deletions: 1, finding_lines: [] }] },
        { role: 'docs', files: [{ path: 'README.md', additions: 2, deletions: 0, finding_lines: [] }] },
      ],
      split_suggestion: { too_big: false, total_lines: 6, proposed_splits: [] },
    });
    expect(d.groups.map((g) => g.role)).toEqual(['tests', 'docs']);
  });

  it('Conformance / Onboarding / EvalRun / MemoryItem', () => {
    expect(() =>
      Conformance.parse({
        spec_id: 's1',
        spec_title: 'Spec',
        items: [{ requirement: 'r', status: 'implemented' }],
        completeness_pct: 80,
      }),
    ).not.toThrow();
    expect(() =>
      Onboarding.parse({
        sections: [{ kind: 'architecture', title: 'T', body: 'b', links: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      EvalRun.parse({
        id: 'r1',
        agent_id: 'a1',
        agent_name: 'Security Reviewer',
        status: 'done',
        error: null,
        provider: 'openrouter',
        model: 'm',
        agent_version: 7,
        dataset_version: 3,
        snapshot_hash: 'h',
        case_count: 8,
        metrics: {
          recall: 0.82,
          precision: 0.91,
          grounding_pass_rate: 0.95,
          invalid_citations: 1,
          cases_passed: 6,
          cases_scored: 8,
          cases_errored: 0,
          cases_total: 8,
        },
        cost_usd: 0.23,
        duration_ms: 12000,
        created_at: '2026-12-10T00:00:00Z',
        finished_at: '2026-12-10T00:01:00Z',
      }),
    ).not.toThrow();
    expect(() =>
      MemoryItem.parse({
        content: 'c',
        scope: 'team',
        kind: 'decision',
        confidence: 0.92,
        sources: [{ pr: 401, context: 'ctx' }],
      }),
    ).not.toThrow();
  });

  it('RunTrace (data2.jsx TRACE single-document)', () => {
    const trace = RunTrace.parse({
      config: { agent: 'Security Reviewer', version: 'v7', model: 'gpt-4.1', pr: 482, source: 'local' },
      stats: { duration_ms: 8200, tokens_in: 14820, tokens_out: 1240, findings: 3, grounding: '3/3 passed' },
      prompt_assembly: { system: 's', user: 'u' },
      tool_calls: [{ tool: 'read_file', args: "'src/config.ts'", meta: '1,240 bytes', ms: 120 }],
      raw_output: '{}',
      memory_pulled: [{ pr: 288, text: 'verified via stripe-signature' }],
      specs_read: ['specs/security-baseline.md'],
      log: [{ t: '00.00', kind: 'info', msg: 'started' }],
    });
    expect(trace.tool_calls).toHaveLength(1);
    // Legacy trace (persisted before cost tracking): no stats.cost_usd still parses.
    expect(trace.stats.cost_usd).toBeUndefined();
    const priced = RunTrace.parse({ ...trace, stats: { ...trace.stats, cost_usd: 0.014 } });
    expect(priced.stats.cost_usd).toBe(0.014);
  });

  it('AC-21: RunTrace with and without project_context (M5)', () => {
    const base = {
      config: { agent: 'A', model: 'm' },
      stats: { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: '0/0' },
      prompt_assembly: { system: 's', user: 'u' },
      tool_calls: [],
      raw_output: '{}',
      memory_pulled: [],
      specs_read: [],
      log: [],
    };
    // Older trace: the key is absent.
    expect(RunTrace.parse(base).project_context).toBeUndefined();
    const withCtx = RunTrace.parse({
      ...base,
      specs_read: ['specs/a.md'],
      project_context: [
        {
          path: 'specs/a.md',
          type: 'specs',
          source: 'agent',
          tokens: 12,
          status: 'included',
          text: '<untrusted source="specs/a.md">\nrule\n</untrusted>',
        },
        { path: 'docs/gone.md', type: 'docs', source: 'security', tokens: 0, status: 'missing', text: null },
      ],
    });
    expect(withCtx.project_context).toHaveLength(2);
    expect(withCtx.project_context?.[1]?.status).toBe('missing');
    expect(() =>
      RunTrace.parse({
        ...base,
        project_context: [{ path: 'x.md', type: 'other', source: 'agent', tokens: 0, status: 'included' }],
      }),
    ).toThrow();
  });

  it('ContextAttachmentsInput rejects duplicate and empty paths (M5)', () => {
    const repo_id = '00000000-0000-4000-8000-000000000001';
    expect(ContextAttachmentsInput.parse({ repo_id, paths: ['a.md', 'b.md'] }).paths).toEqual(['a.md', 'b.md']);
    expect(() => ContextAttachmentsInput.parse({ repo_id, paths: ['a.md', 'a.md'] })).toThrow();
    expect(() => ContextAttachmentsInput.parse({ repo_id, paths: [''] })).toThrow();
    expect(() => ContextAttachmentsInput.parse({ repo_id: 'nope', paths: [] })).toThrow();
  });
});

describe('platform DTOs', () => {
  it('Settings defaults + passthrough', () => {
    const s = Settings.parse({ extra_key: 'x' });
    expect(s.theme).toBe('dark');
    expect((s as Record<string, unknown>).extra_key).toBe('x');
  });

  it('Repo + PrDetail', () => {
    expect(() =>
      Repo.parse({
        id: 'r1',
        workspace_id: 'w1',
        owner: 'acme',
        name: 'payments-api',
        full_name: 'acme/payments-api',
        default_branch: 'main',
        clone_path: null,
        last_polled_at: null,
        created_by: null,
      }),
    ).not.toThrow();
    expect(() =>
      PrDetail.parse({
        number: 482,
        title: 't',
        author: 'a',
        branch: 'b',
        base: 'main',
        head_sha: 'sha',
        additions: 1,
        deletions: 0,
        files_count: 1,
        status: 'open',
        files: [],
        commits: [],
      }),
    ).not.toThrow();
  });
});

describe('M3 intent contracts', () => {
  const baseFinding = {
    id: 'f1',
    severity: 'WARNING' as const,
    category: 'bug' as const,
    title: 't',
    file: 'a.ts',
    start_line: 1,
    end_line: 2,
    rationale: 'r',
    confidence: 0.5,
  };

  it('Intent caps: summary ≤600, ≤10 scope items of ≤200 chars', () => {
    const ok = { summary: 's'.repeat(600), in_scope: Array(10).fill('a'.repeat(200)), out_of_scope: [] };
    expect(Intent.safeParse(ok).success).toBe(true);
    expect(Intent.safeParse({ ...ok, summary: 's'.repeat(601) }).success).toBe(false);
    expect(Intent.safeParse({ ...ok, in_scope: Array(11).fill('a') }).success).toBe(false);
    expect(Intent.safeParse({ ...ok, out_of_scope: ['a'.repeat(201)] }).success).toBe(false);
  });

  it('IntentClassification requires a known confidence', () => {
    const base = { summary: 's', in_scope: [], out_of_scope: [] };
    expect(IntentClassification.safeParse({ ...base, confidence: 'medium' }).success).toBe(true);
    expect(IntentClassification.safeParse({ ...base, confidence: 'certain' }).success).toBe(false);
    expect(IntentClassification.safeParse(base).success).toBe(false);
  });

  it('Finding.in_scope may be absent, true or false', () => {
    expect(Finding.parse(baseFinding).in_scope).toBeUndefined();
    expect(Finding.parse({ ...baseFinding, in_scope: true }).in_scope).toBe(true);
    expect(Finding.parse({ ...baseFinding, in_scope: false }).in_scope).toBe(false);
    expect(Finding.parse({ ...baseFinding, in_scope: null }).in_scope).toBeNull();
    expect(Finding.parse({ ...baseFinding, kind: 'scope_notice' }).kind).toBe('scope_notice');
  });

  it('PrIntentRecord round-trips through PrIntentResponse', () => {
    const record = {
      pr_id: 'p1',
      summary: 'Adds per-IP rate limiting.',
      in_scope: ['Rate limiter middleware'],
      out_of_scope: ['Billing'],
      confidence: 'medium' as const,
      sources: [
        { kind: 'pr_title' as const, ref: 'pr_title', chars: 20, truncated: false, status: 'used' as const },
        { kind: 'pr_body' as const, ref: 'pr_body', chars: 0, truncated: false, status: 'empty' as const },
      ],
      missing_context: [
        { url: 'https://linear.app/acme/issue/PAY-12', kind: 'external' as const, reason: 'unsupported_host' as const },
      ],
      provider: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
      head_sha: 'abc',
      input_hash: 'h',
      usage: { tokens_in: 100, tokens_out: 20, cost_usd: 0.0001 },
      status: 'ok' as const,
      error: null,
      classified_at: '2026-11-27T00:00:00.000Z',
      updated_at: '2026-11-27T00:00:00.000Z',
      stale: false,
    };
    const parsed = PrIntentRecord.parse(JSON.parse(JSON.stringify(record)));
    expect(parsed).toEqual(record);
    expect(PrIntentResponse.parse({ intent: record }).intent).toEqual(record);
    expect(PrIntentResponse.parse({ intent: null }).intent).toBeNull();
    expect(PrIntentRecord.safeParse({ ...record, status: 'pending' }).success).toBe(false);
  });
});

describe('PR Brief contracts (M5, specs/M5-pr-brief.md)', () => {
  const risk = {
    kind: 'security',
    title: 't',
    explanation: 'e',
    severity: 'high' as const,
    file_refs: ['src/a.ts:1-2'],
  };
  const focus = { file: 'src/a.ts', line: 1, reason: 'r' };

  it('AC-20: the seeded brief parses with PrBrief; a brief without summary fails', () => {
    const brief = SEED_PR_BRIEF('x');
    expect(PrBrief.parse(brief)).toEqual(brief);
    expect(brief.head_sha).toBe('x');
    expect(PrBriefResponse.parse({ brief, stale: false }).brief?.summary).toBe(brief.summary);
    expect(PrBriefResponse.parse({ brief: null, stale: false }).brief).toBeNull();
    const { summary: _summary, ...noSummary } = brief;
    expect(PrBrief.safeParse(noSummary).success).toBe(false);
  });

  it('AC-20: BriefModelOutput caps risks at 6, focus items at 8 and titles at 120 characters', () => {
    const ok = { summary: 's', risks: Array(6).fill(risk), review_focus: Array(8).fill(focus) };
    expect(BriefModelOutput.safeParse(ok).success).toBe(true);
    expect(BriefModelOutput.safeParse({ ...ok, risks: Array(7).fill(risk) }).success).toBe(false);
    expect(BriefModelOutput.safeParse({ ...ok, review_focus: Array(9).fill(focus) }).success).toBe(
      false,
    );
    expect(
      BriefModelOutput.safeParse({ ...ok, risks: [{ ...risk, title: 'x'.repeat(121) }] }).success,
    ).toBe(false);
    expect(
      BriefModelOutput.safeParse({ ...ok, review_focus: [{ ...focus, line: 0 }] }).success,
    ).toBe(false);
  });
});
