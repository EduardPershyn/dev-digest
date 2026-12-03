import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Blast, ReadApi } from '../api.js';
import { ToolError, isNotFound } from '../errors.js';
import { toolResult } from '../result.js';

/** Most important symbols first, so the cut ones matter least. */
const MAX_SYMBOLS = 50;

const Output = z.object({
  summary: z.string(),
  changed_symbols: z.number(),
  downstream: z.array(
    z.object({
      symbol: z.string(),
      callers: z.array(z.string()).describe('file:line (caller)'),
      endpoints_affected: z.array(z.string()),
      crons_affected: z.array(z.string()),
    }),
  ),
  omitted_symbols: z.number(),
  degraded: z.boolean(),
  reason: z.string().nullable(),
  note: z.string().optional(),
});
type Output = z.infer<typeof Output>;

export function registerGetBlastRadius(server: McpServer, api: ReadApi): void {
  server.registerTool(
    'get_blast_radius',
    {
      description:
        'Get the code that depends on what a pull request changes: callers, HTTP endpoints and crons of each changed symbol, read from the indexed default branch. Call it when the user asks what a PR can break or affect, or before judging its risk. Calls no model.',
      inputSchema: z.object({
        repo: z.string('Give the repository as owner/name.').describe('owner/name'),
        pr: z.int('Give the PR number.').positive('Give the PR number.').describe('PR number'),
      }),
      outputSchema: Output,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ repo, pr }, ctx) => toolResult(() => blastOf(api, repo, pr, ctx.mcpReq.signal)),
  );
}

async function blastOf(
  api: ReadApi,
  repo: string,
  pr: number,
  signal: AbortSignal,
): Promise<Output> {
  const { id: repoId } = await api.findRepo(repo, signal);
  const pull = await api.getPull(repoId, pr, signal).catch((err: unknown) => {
    if (!isNotFound(err)) throw err;
    throw new ToolError(
      `${repo} #${pr} is not in DevDigest, so nothing was analysed.`,
      'Check the number with the user, or ask them to open the repository in the studio (it imports its pull requests), then retry.',
    );
  });
  const blast = await api.getBlast(pull.id, signal);
  if (blast.changed_files === 0) {
    throw new ToolError(
      `The changed files of ${repo} #${pr} are not stored, so nothing was analysed. Draw no conclusion about its impact.`,
      'Ask the user to open the pull request in the studio (it loads them), then retry.',
    );
  }
  const downstream = blast.downstream.slice(0, MAX_SYMBOLS).map((d) => ({
    symbol: d.symbol,
    callers: d.callers.map((c) => `${c.file}:${c.line} (${c.name})`),
    endpoints_affected: d.endpoints_affected,
    crons_affected: d.crons_affected,
  }));
  return {
    summary: blast.summary,
    changed_symbols: blast.changed_symbols.length,
    downstream,
    omitted_symbols: blast.downstream.length - downstream.length,
    degraded: blast.degraded,
    reason: blast.reason,
    ...(blast.degraded ? { note: degradedNote(blast) } : {}),
  };
}

function degradedNote(blast: Blast): string {
  // With the index switched off a resync changes nothing.
  const next =
    blast.reason === 'flag_off' ? '' : ' The user can resync the repository in the studio.';
  return `The index is missing or incomplete (${blast.reason ?? 'unknown reason'}), so callers may be missing: do not report "no impact".${next}`;
}
