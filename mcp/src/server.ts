import { McpServer } from '@modelcontextprotocol/server';
import type { ReadApi, RunApi } from './api.js';
import { registerGetBlastRadius } from './tools/get-blast-radius.js';
import { registerGetConventions } from './tools/get-conventions.js';
import { registerGetFindings } from './tools/get-findings.js';
import { registerListAgents } from './tools/list-agents.js';
import { registerRunAgentOnPr, type WaitOptions } from './tools/run-agent-on-pr.js';

export const INSTRUCTIONS =
  'DevDigest reviews GitHub pull requests with configured agents. Report only findings these tools return: an error or status "running" is not a clean review. To review a PR, pick an agent with list_agents and call run_agent_on_pr; for an earlier review use get_findings.';

export interface ServerDeps {
  /** The only client the read-only tools get. */
  readApi: ReadApi;
  /** Only `run_agent_on_pr` gets this one. */
  runApi: RunApi;
  wait: WaitOptions;
}

export function buildServer(deps: ServerDeps): McpServer {
  const server = new McpServer(
    { name: 'devdigest', version: '0.0.0' },
    { instructions: INSTRUCTIONS },
  );
  registerListAgents(server, deps.readApi);
  registerRunAgentOnPr(server, deps.runApi, deps.wait);
  registerGetFindings(server, deps.readApi);
  registerGetConventions(server, deps.readApi);
  registerGetBlastRadius(server, deps.readApi);
  return server;
}
