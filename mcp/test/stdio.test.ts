import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');

interface Session {
  stdout: string;
  stderr: string;
  code: number | null;
}

const kills: (() => void)[] = [];
afterEach(() => {
  for (const kill of kills.splice(0)) kill();
});

/** Spawn the server, send JSON-RPC lines, wait for `replies` stdout lines (or exit). */
function runSession(
  command: string,
  args: string[],
  options: { cwd: string; env?: Record<string, string>; messages: object[]; replies: number },
): Promise<Session> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    kills.push(() => child.kill());
    const session: Session = { stdout: '', stderr: '', code: null };
    child.stdout.on('data', (chunk: Buffer) => {
      session.stdout += chunk.toString();
      if (session.stdout.split('\n').length > options.replies) child.stdin.end();
    });
    child.stderr.on('data', (chunk: Buffer) => (session.stderr += chunk.toString()));
    child.stdin.on('error', () => undefined); // the process may exit before reading
    child.on('error', reject);
    child.on('close', (code) => resolve({ ...session, code }));
    for (const message of options.messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  });
}

const HANDSHAKE = [
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    },
  },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
];
// No API listens here: the server must start without it.
const NO_API = { DEVDIGEST_API_URL: 'http://127.0.0.1:9' };

describe('stdio server', () => {
  it('starts without the API and writes only MCP messages to stdout', async () => {
    const session = await runSession('mcp/node_modules/.bin/tsx', ['mcp/src/index.ts'], {
      cwd: ROOT,
      env: NO_API,
      messages: [
        ...HANDSHAKE,
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_agents' } },
      ],
      replies: 3,
    });
    const lines = session.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.jsonrpc)).toEqual(['2.0', '2.0', '2.0']);
    const byId = new Map(lines.map((l) => [l.id, l.result]));
    expect(byId.get(1).serverInfo.name).toBe('devdigest');
    expect(byId.get(1).instructions).toContain('DevDigest');
    expect(byId.get(2).tools.map((t: any) => t.name).sort()).toEqual([
      'get_blast_radius',
      'get_conventions',
      'get_findings',
      'list_agents',
      'run_agent_on_pr',
    ]);
    expect(byId.get(3).isError).toBe(true);
    expect(byId.get(3).content[0].text).toContain('./scripts/dev.sh');
    expect(session.code).toBe(0);
  }, 20_000);

  it('starts with the command of .mcp.json from another directory', async () => {
    const config = JSON.parse(readFileSync(`${ROOT}/.mcp.json`, 'utf8')).mcpServers.devdigest;
    // Claude Code expands this variable; without it the repo root is the cwd.
    const expand = (s: string) => s.replace('${CLAUDE_PROJECT_DIR:-.}', ROOT);
    expect(config.timeout).toBe(900_000);
    const session = await runSession(expand(config.command), config.args.map(expand), {
      cwd: tmpdir(),
      env: NO_API,
      messages: HANDSHAKE,
      replies: 2,
    });
    const lines = session.stdout.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.id)).toEqual([1, 2]);
    expect(lines[1].result.tools).toHaveLength(5);
    expect(session.code).toBe(0);
  }, 20_000);

  it('refuses a malformed wait time', async () => {
    const session = await runSession('mcp/node_modules/.bin/tsx', ['mcp/src/index.ts'], {
      cwd: ROOT,
      env: { ...NO_API, DEVDIGEST_MCP_WAIT_MS: '10 min' },
      messages: HANDSHAKE,
      replies: 2,
    });
    expect(session.stdout).toBe('');
    expect(session.stderr).toContain('DEVDIGEST_MCP_WAIT_MS');
    expect(session.code).toBe(1);
  }, 20_000);

  it('refuses a non-loopback API URL on stderr, with nothing on stdout', async () => {
    const session = await runSession('mcp/node_modules/.bin/tsx', ['mcp/src/index.ts'], {
      cwd: ROOT,
      env: { DEVDIGEST_API_URL: 'http://example.com' },
      messages: HANDSHAKE,
      replies: 2,
    });
    expect(session.stdout).toBe('');
    expect(session.stderr).toContain('DEVDIGEST_API_URL must be');
    expect(session.code).toBe(1);
  }, 20_000);
});
