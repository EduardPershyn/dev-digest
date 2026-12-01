import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { Severity, type ReadApi, type Run } from '../api.js';
import { ToolError, isNotFound } from '../errors.js';
import { RunOutput, doneOutput, runningOutput, toolResult } from '../result.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const Input = z.object({
  run_id: z.string().optional().describe('Exact run; the other selectors are then ignored'),
  repo: z.string().optional().describe('owner/name; needs pr'),
  pr: z
    .int('Give the PR number.')
    .positive('Give the PR number.')
    .optional()
    .describe('PR number; needs repo'),
  agent: z.string().optional().describe('Agent name or id; default: any agent'),
  min_severity: Severity.optional(),
});
type Input = z.infer<typeof Input>;

export function registerGetFindings(server: McpServer, api: ReadApi): void {
  server.registerTool(
    'get_findings',
    {
      description:
        'Read the stored findings of a past DevDigest review; starts nothing. Call it with run_id, or with repo and pr for the latest completed run, when the user asks what an earlier review found. Not needed after run_agent_on_pr returned status "done".',
      inputSchema: Input,
      outputSchema: RunOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args, ctx) =>
      toolResult(() =>
        args.run_id !== undefined
          ? byRunId(api, args.run_id, args, ctx.mcpReq.signal)
          : byPull(api, args, ctx.mcpReq.signal),
      ),
  );
}

async function byRunId(
  api: ReadApi,
  runId: string,
  args: Input,
  signal: AbortSignal,
  notes: string[] = [],
): Promise<RunOutput> {
  const next = 'Use a run_id from an earlier result, or give repo and pr instead.';
  if (!UUID.test(runId)) throw new ToolError(`"${runId}" is not a run id.`, next);
  const run = await api.getRun(runId, signal).catch((err: unknown) => {
    if (isNotFound(err)) throw new ToolError(`Run ${runId} is not in DevDigest.`, next);
    throw err;
  });
  if (run.status === 'running') return runningOutput(run, notes);
  return doneOutput(run, { minSeverity: args.min_severity, notes });
}

async function byPull(api: ReadApi, args: Input, signal: AbortSignal): Promise<RunOutput> {
  if (args.repo === undefined || args.pr === undefined) {
    throw new ToolError('get_findings needs run_id, or both repo and pr.', 'Retry with those.');
  }
  const label = `${args.repo} #${args.pr}`;
  const repo = await api.findRepo(args.repo, signal);
  const agent = args.agent === undefined ? null : await api.findAgent(args.agent, signal);
  const pull = await api.getPull(repo.id, args.pr, signal).catch((err: unknown) => {
    if (!isNotFound(err)) throw err;
    throw new ToolError(
      `${label} is not in DevDigest, so it has no reviews.`,
      'Ask the user whether to review it; run_agent_on_pr imports it.',
    );
  });

  // Newest first.
  const runs = (await api.listRuns(pull.id, signal)).filter(
    (r) => agent === null || r.agent_id === agent.id,
  );
  const doneAt = runs.findIndex((r) => r.status === 'done');
  if (doneAt >= 0) {
    return byRunId(api, runs[doneAt]!.run_id, args, signal, newerRunNote(runs.slice(0, doneAt)));
  }
  const running = runs.find((r) => r.status === 'running');
  if (running) return runningOutput(running);
  throw new ToolError(
    `${label} has no completed run${agent ? ` of "${agent.name}"` : ''}${lastRunText(runs[0])}.`,
    'This is not a clean result. Ask the user whether to review it with run_agent_on_pr.',
  );
}

const MAX_NEWER_RUNS = 5;
const MAX_ERROR_CHARS = 150;

/** Mentions the runs that started after the one shown (none is `done`), running ones first. */
function newerRunNote(newer: Run[]): string[] {
  if (newer.length === 0) return [];
  const isRunning = (r: Run) => r.status === 'running';
  const ordered = [...newer.filter(isRunning), ...newer.filter((r) => !isRunning(r))];
  const runs = ordered
    .slice(0, MAX_NEWER_RUNS)
    .map((r) => `${r.run_id} of ${r.agent_name ?? 'a deleted agent'}: ${statusText(r)}`);
  const more = ordered.length - runs.length;
  return [`Newer runs not shown: ${runs.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`];
}

function statusText(run: Run): string {
  const error = run.error && run.error.length > MAX_ERROR_CHARS
    ? `${run.error.slice(0, MAX_ERROR_CHARS)}…`
    : run.error;
  return `${run.status ?? 'unknown'}${error ? ` (${error})` : ''}`;
}

function lastRunText(run: Run | undefined): string {
  if (!run) return '';
  return `; the last one ended as "${run.status ?? 'unknown'}"${run.error ? ` (${run.error})` : ''}`;
}
