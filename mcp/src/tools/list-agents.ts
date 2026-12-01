import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ReadApi } from '../api.js';
import { toolResult } from '../result.js';

const Output = z.object({
  agents: z.array(
    z.object({ id: z.string(), name: z.string(), description: z.string(), enabled: z.boolean() }),
  ),
});

export function registerListAgents(server: McpServer, api: ReadApi): void {
  server.registerTool(
    'list_agents',
    {
      description:
        'List the review agents configured in DevDigest. Call it before run_agent_on_pr to get a valid agent name or id, or when the user asks which reviewers exist.',
      inputSchema: z.object({}),
      outputSchema: Output,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (_args, ctx) =>
      toolResult(async () => {
        const agents = await api.listAgents(ctx.mcpReq.signal);
        return {
          agents: agents.map(({ id, name, description, enabled }) => ({
            id,
            name,
            description,
            enabled,
          })),
        };
      }),
  );
}
