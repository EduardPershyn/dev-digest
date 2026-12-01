import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ToolError } from '../errors.js';
import { toolResult } from '../result.js';

/** Honest stub: the real blast radius is not built yet. Takes no API client on purpose. */
export function registerGetBlastRadius(server: McpServer): void {
  server.registerTool(
    'get_blast_radius',
    {
      description:
        'NOT IMPLEMENTED: always returns an error. Will show which code a PR can affect. Call it only when the user asks DevDigest for a blast radius.',
      inputSchema: z.object({
        repo: z.string('Give the repository as owner/name.').describe('owner/name'),
        pr: z.int('Give the PR number.').positive('Give the PR number.').describe('PR number'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ repo, pr }) =>
      toolResult(async () => {
        throw new ToolError(
          `get_blast_radius is not implemented yet; nothing was analysed for ${repo} #${pr}. Draw no conclusion about its impact.`,
          'Tell the user DevDigest cannot answer this yet; do not retry.',
        );
      }),
  );
}
