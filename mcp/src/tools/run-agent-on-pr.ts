import type { McpServer, ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { RunApi, RunResult } from '../api.js';
import { ToolError, errorText, isNotFound, isTransient } from '../errors.js';
import { RunOutput, doneOutput, runningOutput, toolResult } from '../result.js';

export interface Clock {
  now(): number;
  /** Resolves after `ms`; rejects when `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface WaitOptions {
  /** How long one call waits for the run. */
  waitMs: number;
  /** The 120 requests/min limit of the API is shared with the studio. */
  pollMs: number;
  clock: Clock;
}

/** A started run costs money: survive short API hiccups before giving up on it. */
const MAX_POLL_FAILURES = 5;

const Input = z.object({
  repo: z.string('Give the repository as owner/name.').describe('owner/name'),
  pr: z.int('Give the PR number.').positive('Give the PR number.').describe('PR number'),
  agent: z.string('Give an agent name or id; list_agents has them.').describe('Agent name or id'),
});

export function registerRunAgentOnPr(server: McpServer, api: RunApi, wait: WaitOptions): void {
  server.registerTool(
    'run_agent_on_pr',
    {
      description:
        'Run one DevDigest review agent on a pull request, wait, and return its complete findings. Call it when the user asks for a (new) review of a PR; it costs model tokens. Imports the PR if needed and joins a run already in progress. Use a disabled agent only when the user names it.',
      inputSchema: Input,
      outputSchema: RunOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    (args, ctx) => toolResult(() => runAgentOnPr(api, wait, args, ctx)),
  );
}

async function runAgentOnPr(
  api: RunApi,
  wait: WaitOptions,
  args: z.infer<typeof Input>,
  ctx: ServerContext,
): Promise<RunOutput> {
  const { signal } = ctx.mcpReq;
  const repo = await api.findRepo(args.repo, signal);
  const agent = await api.findAgent(args.agent, signal);
  const { pull, synced } = await api.syncPull(repo, args.pr, signal);

  const active = (await api.listRuns(pull.id, signal)).find(
    (r) => r.status === 'running' && r.agent_id === agent.id,
  );
  // Cancelled before anything was started: start nothing.
  signal.throwIfAborted();
  const runId = active?.run_id ?? (await api.startReview(pull.id, agent.id));

  const notes: string[] = [];
  if (active) {
    notes.push('Joined a run already in progress; commits pushed after it started are not in it.');
  }
  if (!synced) {
    notes.push(`GitHub was unreachable; the review is of the stored head ${pull.head_sha}.`);
  }

  const run = await waitForRun(api, wait, runId, ctx);
  if (run === null) return runningOutput({ run_id: runId, agent_name: agent.name }, notes);
  return doneOutput(run, { notes });
}

/** Polls until the run is no longer `running`; null when the wait cap is reached first. */
async function waitForRun(
  api: RunApi,
  { waitMs, pollMs, clock }: WaitOptions,
  runId: string,
  ctx: ServerContext,
): Promise<RunResult | null> {
  const { signal } = ctx.mcpReq;
  const start = clock.now();
  let failures = 0;
  for (;;) {
    try {
      const run = await api.getRun(runId, signal);
      if (run.status !== 'running') return run;
      failures = 0;
    } catch (err) {
      if (signal.aborted) throw err;
      failures += 1;
      if (!isTransient(err) || failures >= MAX_POLL_FAILURES) throw lostRun(runId, err);
    }
    const elapsed = clock.now() - start;
    if (elapsed + pollMs > waitMs) return null;
    await reportProgress(ctx, elapsed, waitMs);
    await clock.sleep(pollMs, signal);
  }
}

/** The run was started but its state is unknown, so the id must reach the model. */
function lostRun(runId: string, err: unknown): ToolError {
  if (isNotFound(err)) {
    return new ToolError(
      `Run ${runId} was deleted before it finished.`,
      'This is not a clean result. Ask the user whether to review the PR again.',
    );
  }
  return new ToolError(
    `Run ${runId} was started, but its state cannot be read. ${errorText(err)}`,
    `Do not start it again: call get_findings with run_id ${runId} later.`,
  );
}

async function reportProgress(ctx: ServerContext, elapsed: number, waitMs: number): Promise<void> {
  const progressToken = ctx.mcpReq._meta?.progressToken;
  if (progressToken === undefined) return;
  await ctx.mcpReq.notify({
    method: 'notifications/progress',
    params: {
      progressToken,
      progress: elapsed,
      total: waitMs,
      message: `Review running for ${Math.round(elapsed / 1000)} s`,
    },
  });
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }),
};
