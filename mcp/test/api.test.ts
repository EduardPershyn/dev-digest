import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ReadApi, RunApi, loopbackUrl } from '../src/api.js';
import { ApiError, ApiUnreachableError, isTransient } from '../src/errors.js';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

interface Sent {
  method: string;
  path: string;
  body?: string;
  redirect?: string;
}

/** A fetch that answers every request with one response and records what was sent. */
function fakeFetch(body: unknown, status = 200) {
  const sent: Sent[] = [];
  const fn: typeof fetch = async (input, init) => {
    sent.push({
      method: init?.method ?? 'GET',
      path: new URL(String(input)).pathname,
      ...(init?.body ? { body: String(init.body) } : {}),
      ...(init?.redirect ? { redirect: init.redirect } : {}),
    });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { fn, sent };
}

const REPO = { id: 'repo-1', full_name: 'Acme/Payments-API' };

describe('ReadApi', () => {
  const reads: [string, string, (api: ReadApi) => Promise<unknown>][] = [
    ['agents', '/agents', (api) => api.listAgents()],
    ['repos', '/repos', (api) => api.listRepos()],
    ['pull', '/repos/r1/pulls/3', (api) => api.getPull('r1', 3)],
    ['runs', '/pulls/p1/runs', (api) => api.listRuns('p1')],
    ['run-result', '/runs/x1', (api) => api.getRun('x1')],
    ['conventions', '/repos/r1/conventions', (api) => api.listConventions('r1')],
  ];

  it.each(reads)('parses the %s fixture with one GET', async (name, path, call) => {
    const { fn, sent } = fakeFetch(fixture(name));
    await expect(call(new ReadApi({ fetch: fn }))).resolves.toBeTruthy();
    expect(sent).toEqual([{ method: 'GET', path, redirect: 'error' }]);
  });

  it('has no method that writes', () => {
    const api = new ReadApi();
    expect(api).not.toHaveProperty('syncPull');
    expect(api).not.toHaveProperty('startReview');
  });

  it('escapes ids so they cannot change the path', async () => {
    const { fn, sent } = fakeFetch(fixture('run-result'));
    const api = new ReadApi({ fetch: fn });
    await api.getRun('../agents?x=1');
    expect(sent[0]!.path).toBe('/runs/..%2Fagents%3Fx%3D1');
    await expect(async () => api.getRun('..')).rejects.toThrow('not a valid id');
    expect(sent).toHaveLength(1);
  });
});

describe('RunApi', () => {
  it('syncs with a POST without a body', async () => {
    const { fn, sent } = fakeFetch(fixture('sync'));
    const result = await new RunApi({ fetch: fn }).syncPull(REPO, 3);
    expect(result).toMatchObject({ synced: true, pull: { number: 3, head_sha: 'a1b2c3d4e5f6' } });
    expect(sent).toEqual([
      { method: 'POST', path: '/repos/repo-1/pulls/3/sync', redirect: 'error' },
    ]);
  });

  it('starts one agent with a POST and returns the run id', async () => {
    const { fn, sent } = fakeFetch(fixture('started-runs'));
    const runId = await new RunApi({ fetch: fn }).startReview('p1', 'a1');
    expect(runId).toBe('b5a4c3d2-0000-4111-8222-333344445501');
    expect(sent).toEqual([
      { method: 'POST', path: '/pulls/p1/review', body: '{"agentId":"a1"}', redirect: 'error' },
    ]);
  });

  it('reports a response without a run as an error', async () => {
    const { fn } = fakeFetch({ runs: [] });
    await expect(new RunApi({ fetch: fn }).startReview('p1', 'a1')).rejects.toThrow('get_findings');
  });

  it.each([
    [404, 'does not exist in Acme/Payments-API'],
    [502, 'GitHub token'],
  ])('explains a %i from sync', async (status, text) => {
    const { fn } = fakeFetch({ error: { code: 'x', message: 'y' } }, status);
    await expect(new RunApi({ fetch: fn }).syncPull(REPO, 3)).rejects.toThrow(text);
  });
});

describe('failures', () => {
  it('maps the error envelope to ApiError', async () => {
    const { fn } = fakeFetch({ error: { code: 'not_found', message: 'Run not found' } }, 404);
    const err = await new ReadApi({ fetch: fn }).getRun('x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, code: 'not_found' });
    expect(isTransient(err)).toBe(false);
  });

  it.each([429, 500])('treats %i as transient', async (status) => {
    const { fn } = fakeFetch('<html>', status);
    const err = await new ReadApi({ fetch: fn }).listAgents().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(isTransient(err)).toBe(true);
  });

  it('names the next step when the API is not running', async () => {
    // Port 9 (discard) on loopback: nothing listens there.
    const err = await new ReadApi({ baseUrl: 'http://127.0.0.1:9' })
      .listAgents()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiUnreachableError);
    expect(String(err)).toContain('./scripts/dev.sh');
  });

  it('times out', async () => {
    const server = createServer(() => undefined).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const err = await new ReadApi({ baseUrl, readTimeoutMs: 50 })
      .listAgents()
      .catch((e: unknown) => e);
    server.closeAllConnections();
    server.close();
    expect(err).toBeInstanceOf(ApiUnreachableError);
    expect(String(err)).toContain('did not answer within 0.05 s');
  });

  it('does not follow a redirect', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(302, { location: 'http://example.invalid/' }).end();
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = new ReadApi({ baseUrl }).listAgents();
    await expect(result).rejects.toBeInstanceOf(ApiUnreachableError);
    server.close();
  });

  it('rejects a response it cannot use instead of returning an empty result', async () => {
    for (const body of ['not json', [{ id: 'a' }], {}]) {
      const { fn } = fakeFetch(body);
      await expect(new ReadApi({ fetch: fn }).listAgents()).rejects.toThrow('unexpected format');
    }
  });

  it('passes a client cancellation through', async () => {
    const { fn } = fakeFetch([]);
    const aborting: typeof fetch = async (input, init) => {
      init?.signal?.throwIfAborted();
      return fn(input, init);
    };
    const err = await new ReadApi({ fetch: aborting })
      .listAgents(AbortSignal.abort())
      .catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ApiUnreachableError);
    expect((err as Error).name).toBe('AbortError');
  });
});

describe('loopbackUrl', () => {
  it.each([
    ['http://127.0.0.1:3001', 'http://127.0.0.1:3001'],
    ['http://localhost:3001/', 'http://localhost:3001'],
    ['http://[::1]:3001', 'http://[::1]:3001'],
    ['http://127.1:3001', 'http://127.0.0.1:3001'],
  ])('accepts %s', (raw, normalized) => {
    expect(loopbackUrl(raw)).toBe(normalized);
  });

  it.each([
    'https://example.com',
    'http://127.0.0.1.example.com',
    'http://localhost.example.com',
    'http://127.0.0.1@example.com',
    'http://user:pw@127.0.0.1:3001',
    'http://0.0.0.0:3001',
    'http://192.168.1.10:3001',
    'file:///etc/passwd',
    'not a url',
  ])('refuses %s', (raw) => {
    expect(() => new ReadApi({ baseUrl: raw })).toThrow('DEVDIGEST_API_URL');
  });

  it('defaults to the local API, also for an empty value', () => {
    expect(() => new ReadApi({ baseUrl: '' })).not.toThrow();
  });
});
