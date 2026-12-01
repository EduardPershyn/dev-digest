import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ReadApi, RunApi } from './api.js';
import { buildServer } from './server.js';
import { systemClock } from './tools/run-agent-on-pr.js';

const DEFAULT_WAIT_MS = 600_000;
const POLL_MS = 3_000;

/**
 * stdio entry. stdout carries only MCP messages; everything else goes to stderr.
 * The API does not have to run yet: tools report it when they are called.
 */
try {
  const options = { baseUrl: process.env.DEVDIGEST_API_URL };
  const deps = {
    readApi: new ReadApi(options),
    runApi: new RunApi(options),
    wait: {
      waitMs: waitMs(process.env.DEVDIGEST_MCP_WAIT_MS),
      pollMs: POLL_MS,
      clock: systemClock,
    },
  };
  serveStdio(() => buildServer(deps), {
    onerror: (err) => console.error(`devdigest mcp: ${err.message}`),
  });
} catch (err) {
  console.error(`devdigest mcp: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}

function waitMs(raw: string | undefined): number {
  if (!raw) return DEFAULT_WAIT_MS;
  if (!/^[1-9]\d{0,8}$/.test(raw)) {
    throw new Error(`DEVDIGEST_MCP_WAIT_MS must be a positive number of milliseconds; got "${raw}".`);
  }
  return Number(raw);
}
