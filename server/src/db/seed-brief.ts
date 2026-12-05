import type { PrBrief } from '@devdigest/shared';

/**
 * The seeded PR Brief of demo PR #482 (specs/M5-pr-brief.md). It lets the
 * Overview tab and the e2e flow show a brief without a model call.
 */
export function SEED_PR_BRIEF(headSha: string): PrBrief {
  return {
    summary:
      'Adds rate limiting to the public API endpoints to prevent abuse from unauthenticated clients.',
    risks: {
      risks: [
        {
          kind: 'security',
          title: 'Secret value added to config',
          explanation:
            'The config change adds a literal key; secrets belong in the environment, not the repository.',
          severity: 'high',
          file_refs: ['src/config.ts:12'],
        },
        {
          kind: 'performance',
          title: 'Per-user query in the user list under the new limiter',
          explanation:
            'The user list endpoint changes inside a loop; a query per user multiplies load on the database.',
          severity: 'medium',
          file_refs: ['src/api/users.ts:45-52'],
        },
        {
          kind: 'behaviour',
          title: 'New middleware on every public route',
          explanation:
            'The limiter runs before each public handler; a wrong key or window blocks legitimate clients.',
          severity: 'medium',
          file_refs: ['src/middleware/ratelimit.ts'],
        },
      ],
    },
    review_focus: [
      { file: 'src/config.ts', line: 12, reason: 'Check that no secret is committed with the new settings.' },
      {
        file: 'src/middleware/ratelimit.ts',
        line: 1,
        reason: 'The limiter itself: how clients are keyed and when requests are rejected.',
      },
      { file: 'src/api/users.ts', line: 45, reason: 'The changed loop in the user list endpoint.' },
    ],
    history: { history: [] },
    intent: {
      summary: 'Adds per-IP rate limiting to the public API endpoints.',
      in_scope: ['Rate limiter middleware', 'Public API route config'],
      out_of_scope: ['Authentication', 'Billing'],
    },
    blast: null,
    head_sha: headSha,
    generated_at: '2026-06-01T03:10:00.000Z',
    provider: 'seed',
    model: 'seed',
    usage: { input_tokens: 1450, tokens_in: 1450, tokens_out: 310, cost_usd: null },
    facts: {
      intent: { status: 'used', reason: null },
      blast: { status: 'unavailable', reason: 'no_data' },
      specs: { status: 'unavailable', reason: 'none', paths: [], missing: [] },
      shortened: [],
      files_omitted: 0,
      dropped: { risk_refs: 0, risks: 0, focus: 0 },
      lines_snapped: 0,
    },
  };
}
