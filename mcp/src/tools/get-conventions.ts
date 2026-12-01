import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ConventionList, ReadApi } from '../api.js';
import { toolResult } from '../result.js';

const Output = z.object({
  conventions: z.array(
    z.object({ rule: z.string(), category: z.string().nullable(), evidence: z.string() }),
  ),
  pending: z.number(),
});

export function registerGetConventions(server: McpServer, api: ReadApi): void {
  server.registerTool(
    'get_conventions',
    {
      description:
        "Get a repository's house rules that the user accepted in DevDigest, plus how many still wait for a decision (pending). Call it before writing or judging code in that repository, or when the user asks about its conventions.",
      inputSchema: z.object({
        repo: z.string('Give the repository as owner/name.').describe('owner/name'),
      }),
      outputSchema: Output,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ repo }, ctx) =>
      toolResult(async () => {
        const { id } = await api.findRepo(repo, ctx.mcpReq.signal);
        const { candidates } = await api.listConventions(id, ctx.mcpReq.signal);
        return {
          conventions: candidates
            .filter((c) => c.status === 'accepted')
            .map((c) => ({ rule: c.rule, category: c.category, evidence: evidenceOf(c) })),
          pending: candidates.filter((c) => c.status === 'pending').length,
        };
      }),
  );
}

/** `path`, `path:line` or `path:start-end`. */
function evidenceOf(c: ConventionList['candidates'][number]): string {
  const { evidence_path: path, evidence_start_line: start, evidence_end_line: end } = c;
  if (start === null) return path;
  return end === null || end === start ? `${path}:${start}` : `${path}:${start}-${end}`;
}
