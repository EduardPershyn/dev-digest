import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, type McpServer } from '@modelcontextprotocol/server';
import { ReadApi, RunApi, type ApiOptions } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { systemClock, type WaitOptions } from '../src/tools/run-agent-on-pr.js';

/** Shared by the tool tests: a fake DevDigest API (as `fetch`) and an in-memory MCP client. */

export function fixture(name: string): any {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

type Reply = { status?: number; body: unknown } | (() => { status?: number; body: unknown });

export const apiError = (status: number, code: string, message = code) => ({
  status,
  body: { error: { code, message } },
});

const REPO_ID = fixture('repos')[0].id as string;
const PULL_ID = fixture('pull').id as string;
export const RUN_ID = fixture('run-result').run_id as string;

/** Routes of the API, answered from the fixtures; unknown paths are a 404 envelope. */
export class FakeApi {
  /** `METHOD path` of every request, in order. */
  readonly requests: string[] = [];
  readonly routes: Record<string, Reply> = {
    'GET /agents': { body: fixture('agents') },
    'GET /repos': { body: fixture('repos') },
    [`GET /repos/${REPO_ID}/pulls/3`]: { body: fixture('pull') },
    [`GET /repos/${REPO_ID}/conventions`]: { body: fixture('conventions') },
    [`GET /pulls/${PULL_ID}/runs`]: { body: fixture('runs') },
    [`GET /pulls/${PULL_ID}/blast`]: { body: fixture('blast') },
    [`GET /runs/${RUN_ID}`]: { body: fixture('run-result') },
    [`POST /repos/${REPO_ID}/pulls/3/sync`]: { body: fixture('sync') },
    [`POST /pulls/${PULL_ID}/review`]: { body: fixture('started-runs') },
  };

  static readonly RUNS = `GET /pulls/${PULL_ID}/runs`;
  static readonly RUN = `GET /runs/${RUN_ID}`;
  static readonly SYNC = `POST /repos/${REPO_ID}/pulls/3/sync`;
  static readonly REVIEW = `POST /pulls/${PULL_ID}/review`;
  static readonly PULL = `GET /repos/${REPO_ID}/pulls/3`;
  static readonly BLAST = `GET /pulls/${PULL_ID}/blast`;
  static readonly CONVENTIONS = `GET /repos/${REPO_ID}/conventions`;

  readonly fetch: typeof fetch = async (input, init) => {
    init?.signal?.throwIfAborted();
    const key = `${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`;
    this.requests.push(key);
    const route = this.routes[key] ?? apiError(404, 'not_found');
    const { status = 200, body } = typeof route === 'function' ? route() : route;
    return new Response(JSON.stringify(body), { status });
  };

  /** Methods used so far. */
  methods(): string[] {
    return [...new Set(this.requests.map((r) => r.split(' ')[0]!))];
  }

  writes(): string[] {
    return this.requests.filter((r) => !r.startsWith('GET '));
  }
}

export function serverFor(
  options: ApiOptions,
  wait: WaitOptions = { waitMs: 0, pollMs: 1, clock: systemClock },
): McpServer {
  return buildServer({ readApi: new ReadApi(options), runApi: new RunApi(options), wait });
}

export async function connect(server: McpServer): Promise<Client> {
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}

export interface CallResult {
  isError: boolean;
  data: any;
  text: string;
}

/** Call a tool the way Claude Code reads it: data on success, text on error. */
export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
  options?: Parameters<Client['callTool']>[1],
): Promise<CallResult> {
  const result = await client.callTool({ name, arguments: args }, options);
  const content = result.content as { type: string; text?: string }[];
  return {
    isError: result.isError === true,
    data: result.structuredContent,
    text: content.map((c) => c.text ?? '').join('\n'),
  };
}
