import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { MultiAgentRun, ReviewRunResponse, RunEstimates, RunRequest } from '@devdigest/shared';

/**
 * SPEC-04 — the multi-agent contracts exist twice (server and client `@devdigest/shared` copies)
 * and must stay byte-identical. The fixtures are parsed with the server copy; byte identity makes
 * that a parse with the client copy too (the server CI lane installs no client dependencies).
 */

const repoRoot = path.resolve(__dirname, '..', '..');
const SHARED_FILES = ['observability.ts', 'platform.ts', 'review-api.ts'];

const AGENT_A = '11111111-1111-4111-8111-111111111111';
const AGENT_B = '22222222-2222-4222-8222-222222222222';

const finding = {
  id: 'f1',
  review_id: 'rv1',
  severity: 'CRITICAL',
  category: 'security',
  title: 'Hard-coded secret',
  file: 'src/config.ts',
  start_line: 3,
  end_line: 3,
  rationale: 'r',
  confidence: 0.9,
  accepted_at: null,
  dismissed_at: null,
};

const multiAgentRun = {
  id: 'batch-1',
  pr_id: 'pr-1',
  pr_number: 482,
  pr_title: 'Add config',
  repo_full_name: 'acme/api',
  head_sha: 'abc123',
  ran_at: '2026-12-15T10:00:00.000Z',
  agents: [
    {
      run_id: 'run-a',
      agent_id: AGENT_A,
      agent_name: 'Security',
      provider: 'openai',
      model: 'gpt-x',
      status: 'done',
      error: null,
      duration_ms: 8200,
      tokens_in: 1000,
      tokens_out: 200,
      cost_usd: 0.06,
      score: 72,
      verdict: 'request_changes',
      summary: 'One secret.',
      findings: [finding],
    },
    {
      run_id: 'run-b',
      agent_id: null,
      agent_name: null,
      provider: null,
      model: null,
      status: 'failed',
      error: 'missing provider key',
      duration_ms: null,
      tokens_in: null,
      tokens_out: null,
      cost_usd: null,
      score: null,
      verdict: null,
      summary: null,
      findings: [],
    },
  ],
  groups: [
    {
      id: 'f1',
      file: 'src/config.ts',
      start_line: 3,
      end_line: 3,
      title: 'Hard-coded secret',
      members: [
        { finding_id: 'f1', agent_id: AGENT_A, run_id: 'run-a', severity: 'CRITICAL', title: 'Hard-coded secret' },
      ],
      conflict: false,
    },
  ],
};

describe('SPEC-04 multi-agent contracts', () => {
  it('AC-12: the shared contract files are byte-identical in the server and client copies', () => {
    for (const file of SHARED_FILES) {
      const server = readFileSync(path.join(repoRoot, 'server/src/vendor/shared/contracts', file), 'utf8');
      const client = readFileSync(path.join(repoRoot, 'client/src/vendor/shared/contracts', file), 'utf8');
      // A contract change must land in both copies, byte for byte.
      expect(client, file).toBe(server);
    }
  });

  it('AC-12: the review response carries the parent run id, nullable', () => {
    const base = { pr_id: 'pr-1', runs: [{ run_id: 'run-a', agent_id: AGENT_A, agent_name: 'Security' }], reviews: [] };
    // A started run returns the id of its parent multi-agent run.
    expect(ReviewRunResponse.parse({ ...base, multi_agent_run_id: 'batch-1' }).multi_agent_run_id).toBe('batch-1');
    // A request that resolved to no agent returns null (RV-2).
    expect(ReviewRunResponse.parse({ ...base, runs: [], multi_agent_run_id: null }).multi_agent_run_id).toBeNull();
  });

  it('AC-12: a multi-agent run fixture with a done and an unknown failed agent parses', () => {
    const parsed = MultiAgentRun.parse(multiAgentRun);
    // Both agents survive parsing; the deleted agent keeps a null name (EC-4).
    expect(parsed.agents.map((a) => a.agent_name)).toEqual(['Security', null]);
    // The group keeps its member's attribution.
    expect(parsed.groups[0]!.members[0]).toEqual({
      finding_id: 'f1',
      agent_id: AGENT_A,
      run_id: 'run-a',
      severity: 'CRITICAL',
      title: 'Hard-coded secret',
    });
  });

  it('AC-7: estimates allow a missing duration or cost', () => {
    const parsed = RunEstimates.parse([
      { agent_id: AGENT_A, duration_ms: 8200, cost_usd: 0.06 },
      { agent_id: AGENT_B, duration_ms: null, cost_usd: null },
    ]);
    // "no estimate yet" is a null value, not a missing entry.
    expect(parsed[1]).toEqual({ agent_id: AGENT_B, duration_ms: null, cost_usd: null });
  });

  it('AC-14: agentIds must be 1–50 UUIDs', () => {
    // A list of agent UUIDs is accepted.
    expect(RunRequest.parse({ agentIds: [AGENT_A, AGENT_B] }).agentIds).toEqual([AGENT_A, AGENT_B]);
    // An empty list is rejected.
    expect(RunRequest.safeParse({ agentIds: [] }).success).toBe(false);
    // A non-UUID id is rejected.
    expect(RunRequest.safeParse({ agentIds: ['x'] }).success).toBe(false);
    // More than 50 ids are rejected.
    expect(RunRequest.safeParse({ agentIds: Array.from({ length: 51 }, () => AGENT_A) }).success).toBe(false);
  });

  it('AC-13: the older request forms still parse unchanged', () => {
    // `{ agentId }` and `{ all: true }` keep working (MCP `start_review`).
    expect(RunRequest.parse({ agentId: 'a1' })).toEqual({ agentId: 'a1' });
    expect(RunRequest.parse({ all: true })).toEqual({ all: true });
  });
});
