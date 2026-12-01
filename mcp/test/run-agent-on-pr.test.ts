import { beforeEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { INSTRUCTIONS } from '../src/server.js';
import { systemClock } from '../src/tools/run-agent-on-pr.js';
import { FakeApi, RUN_ID, apiError, call, connect, fixture, serverFor } from './fake-api.js';

const POLL_MS = 3_000;
const WAIT_MS = 600_000;
const ARGS = { repo: 'acme/payments-api', pr: 3, agent: 'Security Reviewer' };
const RUNNING = { ...fixture('run-result'), status: 'running', review: null };

let api: FakeApi;
let client: Client;
let now: number;
/** Called on every sleep, before time moves on. */
let onSleep: () => void | Promise<void>;

beforeEach(async () => {
  api = new FakeApi();
  now = 0;
  onSleep = () => undefined;
  client = await connect(
    serverFor(
      { fetch: api.fetch },
      {
        waitMs: WAIT_MS,
        pollMs: POLL_MS,
        clock: {
          now: () => now,
          sleep: async (ms, signal) => {
            await onSleep();
            now += ms;
            signal.throwIfAborted();
          },
        },
      },
    ),
  );
});

/** The run is `running` for `polls` polls, then answers `reply`. */
function runningFor(polls: number, reply: { status?: number; body: unknown }) {
  let left = polls;
  api.routes[FakeApi.RUN] = () => (left-- > 0 ? { body: RUNNING } : reply);
}
const polls = () => api.requests.filter((r) => r === FakeApi.RUN).length;
const setRuns = (...patches: Record<string, unknown>[]) => {
  const [base] = fixture('runs');
  api.routes[FakeApi.RUNS] = { body: patches.map((p) => ({ ...base, ...p })) };
};

describe('run_agent_on_pr', () => {
  it('syncs, starts one run, waits and returns the stored findings and no others', async () => {
    runningFor(2, { body: fixture('run-result') });
    const { isError, data } = await call(client, 'run_agent_on_pr', ARGS);
    expect(isError).toBe(false);
    expect(api.requests).toEqual([
      'GET /repos',
      'GET /agents',
      FakeApi.SYNC,
      FakeApi.RUNS,
      FakeApi.REVIEW,
      FakeApi.RUN,
      FakeApi.RUN,
      FakeApi.RUN,
    ]);
    expect(now).toBe(2 * POLL_MS);
    expect(data).toMatchObject({ run_id: RUN_ID, status: 'done', verdict: 'request_changes' });
    expect(data.note).toBeUndefined();
    const stored = fixture('run-result').review.findings;
    expect(data.findings.map((f: any) => f.title).sort()).toEqual(
      stored
        .filter((f: any) => f.dismissed_at === null)
        .map((f: any) => f.title)
        .sort(),
    );
    const same = await call(client, 'get_findings', { run_id: RUN_ID });
    expect(data).toEqual(same.data);
  });

  it('writes nothing except sync and review', async () => {
    await call(client, 'run_agent_on_pr', ARGS);
    expect(api.writes()).toEqual([FakeApi.SYNC, FakeApi.REVIEW]);
  });

  it('joins an active run of the same agent instead of starting one', async () => {
    setRuns({ run_id: RUN_ID, status: 'running' });
    runningFor(1, { body: fixture('run-result') });
    const { data } = await call(client, 'run_agent_on_pr', ARGS);
    expect(api.writes()).toEqual([FakeApi.SYNC]);
    expect(data).toMatchObject({ run_id: RUN_ID, status: 'done' });
    expect(data.note).toContain('Joined a run');
  });

  it("does not join another agent's active run", async () => {
    setRuns({ run_id: 'other', status: 'running', agent_id: fixture('agents')[1].id });
    const { data } = await call(client, 'run_agent_on_pr', ARGS);
    expect(api.writes()).toEqual([FakeApi.SYNC, FakeApi.REVIEW]);
    expect(data.run_id).toBe(RUN_ID);
  });

  it.each([
    ['failed', { status: 'failed', error: 'provider timeout', review: null }, 'provider timeout'],
    ['cancelled', { status: 'cancelled', error: null, review: null }, 'cancelled'],
    ['review-less', { status: 'done', review: null }, 'no stored review'],
  ])('a %s run is an error, never an empty result', async (_name, patch, text) => {
    runningFor(1, { body: { ...fixture('run-result'), ...patch } });
    const result = await call(client, 'run_agent_on_pr', ARGS);
    expect(result.isError).toBe(true);
    expect(result.data).toBeUndefined();
    expect(result.text).toContain(text);
    expect(result.text).toContain('not a clean result');
    expect(result.text).toContain('run_agent_on_pr');
  });

  it('at the wait cap returns status running and points to get_findings', async () => {
    runningFor(Infinity, { body: null });
    const { isError, data } = await call(client, 'run_agent_on_pr', ARGS);
    expect(isError).toBe(false);
    expect(now).toBe(WAIT_MS);
    expect(polls()).toBe(WAIT_MS / POLL_MS + 1);
    expect(data).toMatchObject({
      run_id: RUN_ID,
      status: 'running',
      agent: 'Security Reviewer',
      counts: null,
      findings: [],
    });
    expect(data.note).toContain(`get_findings with run_id ${RUN_ID}`);
    expect(api.writes()).toEqual([FakeApi.SYNC, FakeApi.REVIEW]);
  });

  it('a client cancel stops polling and leaves the run going', async () => {
    runningFor(Infinity, { body: null });
    const controller = new AbortController();
    onSleep = async () => {
      if (polls() < 3) return;
      controller.abort();
      // Let the cancellation notification reach the server.
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const result = call(client, 'run_agent_on_pr', ARGS, { signal: controller.signal });
    await expect(result).rejects.toThrow();
    const requests = api.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.requests).toHaveLength(requests);
    expect(polls()).toBe(3);
    expect(api.writes()).toEqual([FakeApi.SYNC, FakeApi.REVIEW]);
  });

  it('a client cancel before the start starts no run', async () => {
    const controller = new AbortController();
    api.routes[FakeApi.RUNS] = () => {
      controller.abort();
      return { body: [] };
    };
    const fetchWithDelay = api.fetch;
    const slow: typeof fetch = async (input, init) => {
      const res = await fetchWithDelay(input, init);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return res;
    };
    const slowClient = await connect(serverFor({ fetch: slow }));
    const result = call(slowClient, 'run_agent_on_pr', ARGS, { signal: controller.signal });
    await expect(result).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.writes()).toEqual([FakeApi.SYNC]);
  });

  it('says the stored head was reviewed when GitHub was unreachable', async () => {
    api.routes[FakeApi.SYNC] = { body: { ...fixture('sync'), synced: false } };
    const { data } = await call(client, 'run_agent_on_pr', ARGS);
    expect(data.status).toBe('done');
    expect(data.note).toContain('GitHub was unreachable');
    expect(data.note).toContain(`stored head ${fixture('pull').head_sha}`);
  });

  it('accepts every id and name from list_agents, also of a disabled agent', async () => {
    const { data } = await call(client, 'list_agents');
    expect(data.agents.some((a: any) => !a.enabled)).toBe(true);
    for (const agent of data.agents) {
      for (const ref of [agent.id, agent.name, agent.name.toUpperCase()]) {
        api.requests.length = 0;
        const bodies: string[] = [];
        const spy: typeof fetch = async (input, init) => {
          if (init?.body) bodies.push(String(init.body));
          return api.fetch(input, init);
        };
        const spied = await connect(serverFor({ fetch: spy }));
        const result = await call(spied, 'run_agent_on_pr', { ...ARGS, agent: ref });
        expect(result.isError).toBe(false);
        expect(bodies).toEqual([JSON.stringify({ agentId: agent.id })]);
      }
    }
  });

  it('an ambiguous agent name lists the ids and starts nothing', async () => {
    const agents = fixture('agents').map((a: any) => ({ ...a, name: 'Twin' }));
    api.routes['GET /agents'] = { body: agents };
    const { isError, text } = await call(client, 'run_agent_on_pr', { ...ARGS, agent: 'twin' });
    expect(isError).toBe(true);
    for (const a of agents) expect(text).toContain(a.id);
    expect(api.writes()).toEqual([]);
  });

  it.each([
    ['unknown repo', { ...ARGS, repo: 'acme/nope' }, 'Acme/Payments-API'],
    ['unknown agent', { ...ARGS, agent: 'Nope' }, 'list_agents'],
    ['missing repo', { pr: 3, agent: 'x' }, 'Give the repository as owner/name'],
    ['missing pr', { repo: 'a/b', agent: 'x' }, 'Give the PR number'],
    ['missing agent', { repo: 'a/b', pr: 3 }, 'list_agents'],
  ])('%s names the next step and starts nothing', async (_name, args, text) => {
    const result = await call(client, 'run_agent_on_pr', args);
    expect(result.isError).toBe(true);
    expect(result.text).toContain(text);
    expect(api.writes()).toEqual([]);
  });

  it.each([
    ['a PR that is not on GitHub', apiError(404, 'not_found'), 'Check the repository and the number'],
    ['GitHub unavailable and PR not stored', apiError(502, 'external_service_error'), 'GitHub token'],
  ])('%s names the next step and starts nothing', async (_name, reply, text) => {
    api.routes[FakeApi.SYNC] = reply;
    const result = await call(client, 'run_agent_on_pr', ARGS);
    expect(result.isError).toBe(true);
    expect(result.text).toContain(text);
    expect(api.writes()).toEqual([FakeApi.SYNC]);
  });

  it('an unreachable API names the next step', async () => {
    const offline = await connect(serverFor({ baseUrl: 'http://127.0.0.1:9' }));
    const { isError, text } = await call(offline, 'run_agent_on_pr', ARGS);
    expect(isError).toBe(true);
    expect(text).toContain('./scripts/dev.sh');
  });

  it('survives short API failures while polling', async () => {
    const replies = [apiError(429, 'rate_limited'), apiError(500, 'internal_error')];
    api.routes[FakeApi.RUN] = () => replies.shift() ?? { body: fixture('run-result') };
    const { data } = await call(client, 'run_agent_on_pr', ARGS);
    expect(data.status).toBe('done');
    expect(polls()).toBe(3);
  });

  it('a lasting API failure names the started run and get_findings', async () => {
    api.routes[FakeApi.RUN] = apiError(500, 'internal_error');
    const { isError, text } = await call(client, 'run_agent_on_pr', ARGS);
    expect(isError).toBe(true);
    expect(text).toContain(`get_findings with run_id ${RUN_ID}`);
    expect(polls()).toBe(5);
  });

  it('a run deleted while waiting is an error', async () => {
    runningFor(1, apiError(404, 'not_found'));
    const { isError, text } = await call(client, 'run_agent_on_pr', ARGS);
    expect(isError).toBe(true);
    expect(text).toContain('was deleted');
    expect(text).toContain('not a clean result');
  });

  it('sends progress only when the client asked for it', async () => {
    runningFor(3, { body: fixture('run-result') });
    const seen: number[] = [];
    await call(client, 'run_agent_on_pr', ARGS, { onprogress: (p) => seen.push(p.progress) });
    expect(seen).toEqual([0, POLL_MS, 2 * POLL_MS]);
  });
});

describe('systemClock', () => {
  it('sleeps, and stops sleeping when the signal aborts', async () => {
    await systemClock.sleep(1, new AbortController().signal);
    const controller = new AbortController();
    const sleep = systemClock.sleep(60_000, controller.signal);
    controller.abort();
    await expect(sleep).rejects.toThrow();
    await expect(systemClock.sleep(60_000, controller.signal)).rejects.toThrow();
    expect(systemClock.now()).toBeGreaterThan(0);
  });
});

describe('tool list', () => {
  const READ_ONLY = ['list_agents', 'get_findings', 'get_conventions', 'get_blast_radius'];

  it('has exactly the five tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_ONLY, 'run_agent_on_pr'].sort());
  });

  it('every description says when to call the tool', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) expect(tool.description, tool.name).toMatch(/\bCall it\b/);
  });

  it('run_agent_on_pr limits disabled agents to the ones the user names', async () => {
    const { tools } = await client.listTools();
    const run = tools.find((t) => t.name === 'run_agent_on_pr');
    expect(run?.description).toContain('Use a disabled agent only when the user names it');
  });

  it('input schemas are flat: scalar properties, no union at the root', async () => {
    const { tools } = await client.listTools();
    for (const { name, inputSchema } of tools) {
      expect(inputSchema.type, name).toBe('object');
      for (const key of ['anyOf', 'oneOf', 'allOf', '$ref']) {
        expect(inputSchema, name).not.toHaveProperty(key);
      }
      for (const [arg, schema] of Object.entries(inputSchema.properties ?? {})) {
        expect(['string', 'integer'], `${name}.${arg}`).toContain((schema as any).type);
      }
    }
    const args = Object.fromEntries(
      tools.map((t) => [t.name, [Object.keys(t.inputSchema.properties ?? {}), t.inputSchema.required ?? []]]),
    );
    expect(args).toEqual({
      list_agents: [[], []],
      run_agent_on_pr: [['repo', 'pr', 'agent'], ['repo', 'pr', 'agent']],
      get_findings: [['run_id', 'repo', 'pr', 'agent', 'min_severity'], []],
      get_conventions: [['repo'], ['repo']],
      get_blast_radius: [['repo', 'pr'], ['repo', 'pr']],
    });
  });

  it('annotations are the ones in Design', async () => {
    const { tools } = await client.listTools();
    for (const { name, annotations } of tools) {
      expect(annotations, name).toEqual(
        READ_ONLY.includes(name)
          ? { readOnlyHint: true, openWorldHint: false }
          : {
              readOnlyHint: false,
              destructiveHint: false,
              idempotentHint: false,
              openWorldHint: true,
            },
      );
    }
  });

  it('tools that return data declare an object output schema', async () => {
    const { tools } = await client.listTools();
    for (const { name, outputSchema } of tools) {
      if (name === 'get_blast_radius') expect(outputSchema).toBeUndefined();
      else expect(outputSchema?.type, name).toBe('object');
    }
  });

  it('costs at most 8,000 characters with the instructions', async () => {
    const list = await client.listTools();
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    const size = JSON.stringify({ tools: list.tools }).length + INSTRUCTIONS.length;
    expect(size).toBeLessThanOrEqual(8_000);
  });
});
