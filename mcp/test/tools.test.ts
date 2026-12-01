import { beforeEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { FakeApi, RUN_ID, apiError, call, connect, fixture, serverFor } from './fake-api.js';

let api: FakeApi;
let client: Client;

beforeEach(async () => {
  api = new FakeApi();
  client = await connect(serverFor({ fetch: api.fetch }));
});

const BY_PR = { repo: 'acme/payments-api', pr: 3 };
const FINDING_KEYS = ['severity', 'category', 'title', 'file', 'lines', 'rationale'];
const RUN_OUTPUT_KEYS = [
  'run_id',
  'status',
  'agent',
  'verdict',
  'score',
  'summary',
  'counts',
  'findings',
  'omitted',
  'dismissed',
];
const keys = (o: object) => Object.keys(o).sort();

describe('list_agents', () => {
  it('returns every agent, disabled ones included, with the ids of the API', async () => {
    const { isError, data } = await call(client, 'list_agents');
    expect(isError).toBe(false);
    expect(data).toEqual({
      agents: fixture('agents').map((a: any) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        enabled: a.enabled,
      })),
    });
    expect(data.agents.map((a: any) => a.enabled)).toEqual([true, false]);
    expect(api.requests).toEqual(['GET /agents']);
  });

  it('returns structuredContent only, without a text copy', async () => {
    const result = await client.callTool({ name: 'list_agents', arguments: {} });
    expect(result.structuredContent).toBeDefined();
    expect(result.content).toEqual([]);
  });

  it('is an error, not an empty list, when the API fails', async () => {
    api.routes['GET /agents'] = apiError(500, 'internal_error', 'Internal error');
    const { isError, data, text } = await call(client, 'list_agents');
    expect(isError).toBe(true);
    expect(data).toBeUndefined();
    expect(text).toContain('Retry once');
  });

  it('is an error naming the next step when the API is not running', async () => {
    const offline = await connect(serverFor({ baseUrl: 'http://127.0.0.1:9' }));
    const { isError, text } = await call(offline, 'list_agents');
    expect(isError).toBe(true);
    expect(text).toContain('./scripts/dev.sh');
  });
});

describe('get_findings by run_id', () => {
  it('returns the stored review of that run', async () => {
    const { data } = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(data).toEqual({
      run_id: RUN_ID,
      status: 'done',
      agent: 'Security Reviewer',
      verdict: 'request_changes',
      score: 42,
      summary: 'A secret is committed.',
      counts: { critical: 2, warning: 0, suggestion: 1 },
      findings: [
        expect.objectContaining({
          title: '2 issues outside the PR intent',
          kind: 'scope_notice',
          lines: '1',
        }),
        {
          severity: 'CRITICAL',
          category: 'security',
          title: 'Hardcoded key',
          file: 'src/config.ts',
          lines: '11',
          rationale: 'A live key is committed.',
          suggestion: 'Read it from the environment.',
        },
        expect.objectContaining({ title: 'Rename the option', lines: '20-22' }),
      ],
      omitted: 0,
      dismissed: 1,
    });
    expect(api.requests).toEqual([FakeApi.RUN]);
  });

  it('has exactly the documented keys', async () => {
    const { data } = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(keys(data)).toEqual([...RUN_OUTPUT_KEYS].sort());
    expect(keys(data.findings[0])).toEqual([...FINDING_KEYS, 'kind'].sort());
    expect(keys(data.findings[1])).toEqual([...FINDING_KEYS, 'suggestion'].sort());
    expect(keys(data.findings[2])).toEqual([...FINDING_KEYS].sort());
  });

  it('min_severity filters the findings but not the counts', async () => {
    const { data } = await call(client, 'get_findings', {
      run_id: RUN_ID,
      min_severity: 'WARNING',
    });
    expect(data.findings.map((f: any) => f.severity)).toEqual(['CRITICAL', 'CRITICAL']);
    expect(data.counts).toEqual({ critical: 2, warning: 0, suggestion: 1 });
    expect(data.omitted).toBe(0);
  });

  it('returns 20 of 25, most severe first, and only counts dismissed ones', async () => {
    const run = fixture('run-result');
    const base = run.review.findings[0];
    const severities = ['SUGGESTION', 'WARNING', 'CRITICAL', 'WARNING', 'SUGGESTION'];
    run.review.findings = [
      ...Array.from({ length: 25 }, (_, i) => ({
        ...base,
        id: `f${i}`,
        title: `Finding ${i}`,
        severity: severities[i % 5],
      })),
      { ...base, title: 'Dismissed', severity: 'CRITICAL', dismissed_at: '2026-06-02T00:00:00Z' },
    ];
    api.routes[FakeApi.RUN] = { body: run };
    const { data } = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(data.findings.map((f: any) => f.severity)).toEqual([
      ...Array(5).fill('CRITICAL'),
      ...Array(10).fill('WARNING'),
      ...Array(5).fill('SUGGESTION'),
    ]);
    expect(data.omitted).toBe(5);
    expect(data.counts).toEqual({ critical: 5, warning: 10, suggestion: 10 });
    expect(data.dismissed).toBe(1);
    expect(JSON.stringify(data)).not.toContain('"Dismissed"');

    // The cap applies after min_severity, so nothing is omitted here.
    const high = await call(client, 'get_findings', { run_id: RUN_ID, min_severity: 'WARNING' });
    expect(high.data.findings).toHaveLength(15);
    expect(high.data.omitted).toBe(0);
    expect(high.data.counts).toEqual({ critical: 5, warning: 10, suggestion: 10 });
  });

  it('a clean review is an empty list with an explicit verdict and counts', async () => {
    const run = fixture('run-result');
    run.review = { ...run.review, verdict: 'approve', findings: [] };
    api.routes[FakeApi.RUN] = { body: run };
    const { data } = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(data).toMatchObject({
      status: 'done',
      verdict: 'approve',
      counts: { critical: 0, warning: 0, suggestion: 0 },
      findings: [],
    });
  });

  it('a running run has no counts and says to come back', async () => {
    api.routes[FakeApi.RUN] = {
      body: { ...fixture('run-result'), status: 'running', review: null },
    };
    const { data } = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(data).toMatchObject({ status: 'running', counts: null, verdict: null });
    expect(data.note).toContain(`get_findings with run_id ${RUN_ID}`);
    expect(keys(data)).toEqual([...RUN_OUTPUT_KEYS, 'note'].sort());
  });

  it.each([
    ['failed', { status: 'failed', error: 'provider timeout', review: null }, 'provider timeout'],
    ['cancelled', { status: 'cancelled', error: null, review: null }, 'cancelled'],
    ['review-less', { status: 'done', review: null }, 'run_agent_on_pr'],
    // A cancelled run may have stored a review before it stopped.
    ['cancelled with a review', { status: 'cancelled' }, 'cancelled'],
  ])('a %s run is an error, never an empty result', async (_name, patch, text) => {
    api.routes[FakeApi.RUN] = { body: { ...fixture('run-result'), ...patch } };
    const result = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(result.isError).toBe(true);
    expect(result.data).toBeUndefined();
    expect(result.text).toContain(text);
    expect(result.text).toContain('not a clean result');
    expect(result.text).toContain('run_agent_on_pr');
  });

  it('an unknown or malformed run_id names the next step', async () => {
    const unknown = await call(client, 'get_findings', {
      run_id: '00000000-0000-4000-8000-00000000ffff',
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('give repo and pr instead');
    api.requests.length = 0;
    const malformed = await call(client, 'get_findings', { run_id: 'latest' });
    expect(malformed.isError).toBe(true);
    expect(malformed.text).toContain('give repo and pr instead');
    expect(api.requests).toEqual([]);
  });
});

describe('get_findings by repo and pr', () => {
  const setRuns = (...patches: Record<string, unknown>[]) => {
    const [base] = fixture('runs');
    api.routes[FakeApi.RUNS] = { body: patches.map((p) => ({ ...base, ...p })) };
  };

  it('returns the latest done run, for a repo in any case', async () => {
    const { data } = await call(client, 'get_findings', BY_PR);
    expect(data.run_id).toBe(RUN_ID);
    expect(data.note).toBeUndefined();
    expect(api.methods()).toEqual(['GET']);
  });

  it.each([
    ['failed', 'provider timeout'],
    ['running', null],
  ])('mentions a newer %s run in note', async (status, error) => {
    setRuns({ run_id: 'newer-run', status, error }, {});
    const { data } = await call(client, 'get_findings', BY_PR);
    expect(data.run_id).toBe(RUN_ID);
    expect(data.note).toContain('newer-run');
    expect(data.note).toContain(status);
    if (error) expect(data.note).toContain(error);
  });

  it('mentions every newer run, so none hides another', async () => {
    setRuns(
      { run_id: 'n1', status: 'cancelled' },
      { run_id: 'n2', status: 'failed', error: 'boom' },
      { run_id: 'n3', status: 'running' },
      {},
      { run_id: 'older', status: 'failed' },
    );
    const { data } = await call(client, 'get_findings', BY_PR);
    expect(data.run_id).toBe(RUN_ID);
    for (const text of ['n1', 'cancelled', 'n2', 'failed (boom)', 'n3', 'running']) {
      expect(data.note).toContain(text);
    }
    expect(data.note).not.toContain('older');
  });

  it('keeps the note short, and never drops a running run from it', async () => {
    const failed = Array.from({ length: 50 }, (_, i) => ({
      run_id: `f${i}`,
      status: 'failed',
      error: 'e'.repeat(5_000),
    }));
    setRuns(...failed, { run_id: 'live', status: 'running' }, {});
    const { data } = await call(client, 'get_findings', BY_PR);
    expect(data.note).toContain('live of Security Reviewer: running');
    expect(data.note).toContain('f0');
    expect(data.note).toContain('and 46 more');
    expect(data.note.length).toBeLessThan(1_500);
  });

  it('filters by agent name or id', async () => {
    const [, performance] = fixture('agents');
    setRuns({ run_id: 'other', agent_id: performance.id }, {});
    const byName = await call(client, 'get_findings', { ...BY_PR, agent: 'security reviewer' });
    expect(byName.data.run_id).toBe(RUN_ID);
    // The other agent's newer run is not "a newer run" of this one.
    expect(byName.data.note).toBeUndefined();
    const byId = await call(client, 'get_findings', {
      ...BY_PR,
      agent: fixture('agents')[0].id,
      min_severity: 'CRITICAL',
    });
    expect(byId.data.findings).toHaveLength(2);
  });

  it('none done but one running: status running', async () => {
    setRuns({ run_id: 'live', status: 'running' }, { status: 'failed' });
    const { data } = await call(client, 'get_findings', BY_PR);
    expect(data).toMatchObject({ run_id: 'live', status: 'running', counts: null });
  });

  it.each([
    ['no runs', []],
    ['only failed runs', [{ status: 'failed', error: 'no key' }]],
  ])('%s: an error pointing to run_agent_on_pr', async (_name, runs) => {
    setRuns(...runs);
    const { isError, text } = await call(client, 'get_findings', BY_PR);
    expect(isError).toBe(true);
    expect(text).toContain('run_agent_on_pr');
    expect(text).toContain('not a clean result');
    if (runs.length > 0) expect(text).toContain('no key');
  });

  it('a done run without a review is an error', async () => {
    api.routes[FakeApi.RUN] = { body: { ...fixture('run-result'), review: null } };
    const { isError, text } = await call(client, 'get_findings', BY_PR);
    expect(isError).toBe(true);
    expect(text).toContain('run_agent_on_pr');
  });

  it.each([{}, { repo: 'acme/payments-api' }, { pr: 3 }, { agent: 'x' }])(
    'missing arguments name the next step: %j',
    async (args) => {
      const { isError, text } = await call(client, 'get_findings', args);
      expect(isError).toBe(true);
      expect(text).toContain('needs run_id, or both repo and pr');
      expect(api.requests).toEqual([]);
    },
  );

  it('an unknown repo lists the imported ones', async () => {
    const { isError, text } = await call(client, 'get_findings', { repo: 'acme/nope', pr: 3 });
    expect(isError).toBe(true);
    expect(text).toContain('Acme/Payments-API');
    expect(text).toContain('studio');
  });

  it('no imported repo at all says so', async () => {
    api.routes['GET /repos'] = { body: [] };
    const { text } = await call(client, 'get_findings', BY_PR);
    expect(text).toContain('No repository is imported yet');
  });

  it('an unknown PR points to run_agent_on_pr', async () => {
    const { isError, text } = await call(client, 'get_findings', { ...BY_PR, pr: 99 });
    expect(isError).toBe(true);
    expect(text).toContain('run_agent_on_pr');
  });

  it('an unknown agent points to list_agents', async () => {
    const { isError, text } = await call(client, 'get_findings', { ...BY_PR, agent: 'Nope' });
    expect(isError).toBe(true);
    expect(text).toContain('list_agents');
  });

  it('an ambiguous agent name lists the ids', async () => {
    const agents = fixture('agents').map((a: any) => ({ ...a, name: 'Twin' }));
    api.routes['GET /agents'] = { body: agents };
    const { isError, text } = await call(client, 'get_findings', { ...BY_PR, agent: 'twin' });
    expect(isError).toBe(true);
    for (const a of agents) expect(text).toContain(a.id);
  });
});

describe('get_conventions', () => {
  it('returns accepted rules only, plus the pending count', async () => {
    const { data } = await call(client, 'get_conventions', { repo: 'ACME/payments-api' });
    expect(data).toEqual({
      conventions: [
        {
          rule: 'Use relative imports ending in .js',
          category: 'imports',
          evidence: 'src/app.ts:3-5',
        },
        { rule: 'No default exports', category: null, evidence: 'src/app.ts' },
      ],
      pending: 1,
    });
    expect(api.requests).toEqual(['GET /repos', FakeApi.CONVENTIONS]);
  });

  it('unknown and missing repo name the next step', async () => {
    const unknown = await call(client, 'get_conventions', { repo: 'acme/nope' });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('Acme/Payments-API');
    const missing = await call(client, 'get_conventions');
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('Give the repository as owner/name');
  });
});

describe('get_blast_radius', () => {
  const setBlast = (patch: Record<string, unknown>) => {
    api.routes[FakeApi.BLAST] = { body: { ...fixture('blast'), ...patch } };
  };

  it('returns the map of the API, for a repo in any case', async () => {
    const { isError, data } = await call(client, 'get_blast_radius', BY_PR);
    expect(isError).toBe(false);
    expect(data).toEqual({
      summary: '3 changed symbols · 3 callers · 2 endpoints · 1 cron',
      changed_symbols: 3,
      downstream: [
        {
          symbol: 'rateLimit',
          callers: ['src/routes/public.ts:14 (publicRoutes)', 'src/routes/admin.ts:9 (adminRoutes)'],
          endpoints_affected: ['GET /v1/charges', 'POST /v1/charges'],
          crons_affected: [],
        },
        {
          symbol: 'resetLimits',
          callers: ['src/jobs/nightly.ts:22 (nightly)'],
          endpoints_affected: [],
          crons_affected: ['0 3 * * *'],
        },
      ],
      omitted_symbols: 0,
      degraded: false,
      reason: null,
    });
    expect(api.requests).toEqual(['GET /repos', FakeApi.PULL, FakeApi.BLAST]);
  });

  it('a degraded map keeps its reason and warns against "no impact"', async () => {
    setBlast({ degraded: true, reason: 'index_partial' });
    const { data } = await call(client, 'get_blast_radius', BY_PR);
    expect(data).toMatchObject({ degraded: true, reason: 'index_partial' });
    expect(data.downstream).toHaveLength(2);
    expect(data.note).toContain('index_partial');
    expect(data.note).toContain('callers may be missing');
    expect(data.note).toContain('do not report "no impact"');
    expect(data.note).toContain('resync');
    setBlast({ degraded: true, reason: 'flag_off' });
    expect((await call(client, 'get_blast_radius', BY_PR)).data.note).not.toContain('resync');
    expect(keys(data)).toEqual(
      [
        'summary',
        'changed_symbols',
        'downstream',
        'omitted_symbols',
        'degraded',
        'reason',
        'note',
      ].sort(),
    );
  });

  it('returns the first 50 of 51 symbols and counts the omitted one', async () => {
    const [group] = fixture('blast').downstream;
    setBlast({
      downstream: Array.from({ length: 51 }, (_, i) => ({ ...group, symbol: `s${i}` })),
    });
    const { data } = await call(client, 'get_blast_radius', BY_PR);
    expect(data.downstream.map((d: any) => d.symbol)).toEqual(
      Array.from({ length: 50 }, (_, i) => `s${i}`),
    );
    expect(data.omitted_symbols).toBe(1);
  });

  it('no callers in a complete index is an empty map without a note', async () => {
    setBlast({ downstream: [], summary: '3 changed symbols · 0 callers · 0 endpoints · 0 crons' });
    const { isError, data } = await call(client, 'get_blast_radius', BY_PR);
    expect(isError).toBe(false);
    expect(data).toMatchObject({ downstream: [], changed_symbols: 3, degraded: false });
    expect(data.note).toBeUndefined();
  });

  it('a PR without stored files is an error that names the next step', async () => {
    setBlast({ changed_symbols: [], downstream: [], changed_files: 0 });
    const { isError, data, text } = await call(client, 'get_blast_radius', BY_PR);
    expect(isError).toBe(true);
    expect(data).toBeUndefined();
    expect(text).toContain('Draw no conclusion');
    expect(text).toContain('open the pull request in the studio');
  });

  it('an unknown repo lists the imported ones', async () => {
    const { isError, text } = await call(client, 'get_blast_radius', { repo: 'acme/no', pr: 3 });
    expect(isError).toBe(true);
    expect(text).toContain('Acme/Payments-API');
  });

  it('an unknown PR names the next step', async () => {
    const { isError, text } = await call(client, 'get_blast_radius', { ...BY_PR, pr: 99 });
    expect(isError).toBe(true);
    expect(text).toContain('#99 is not in DevDigest');
    expect(text).toContain('studio');
  });

  it('an API failure is an error, not an empty map', async () => {
    api.routes[FakeApi.BLAST] = apiError(500, 'internal_error', 'Internal error');
    const { isError, text } = await call(client, 'get_blast_radius', BY_PR);
    expect(isError).toBe(true);
    expect(text).toContain('Retry once');
  });

  it('its description says that the map is of the indexed default branch', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'get_blast_radius');
    expect(tool?.description).toContain('indexed default branch');
  });
});

describe('read-only tools', () => {
  it('send only GET requests', async () => {
    await call(client, 'list_agents');
    await call(client, 'get_findings', BY_PR);
    await call(client, 'get_findings', { run_id: RUN_ID });
    await call(client, 'get_findings', { ...BY_PR, pr: 99 });
    await call(client, 'get_conventions', { repo: 'acme/payments-api' });
    await call(client, 'get_blast_radius', BY_PR);
    await call(client, 'get_blast_radius', { ...BY_PR, pr: 99 });
    expect(api.methods()).toEqual(['GET']);
  });
});
