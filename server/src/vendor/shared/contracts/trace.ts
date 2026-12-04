import { z } from 'zod';
import { ProjectContextEntry } from './context.js';

/**
 * Run trace. The ENTIRE trace of one run is persisted as a SINGLE
 * jsonb document in `run_traces` (not per-row). Live events stream via SSE
 * during the run; the full log is written once on completion.
 */

export const RunEventKind = z.enum(['info', 'tool', 'result', 'error']);
export type RunEventKind = z.infer<typeof RunEventKind>;

/** A single live-log line. `t` = elapsed timestamp string (e.g. "00.31"). */
export const RunLogLine = z.object({
  t: z.string(),
  kind: RunEventKind,
  msg: z.string(),
});
export type RunLogLine = z.infer<typeof RunLogLine>;

/** SSE payload streamed on `/runs/:id/events`. */
export const RunEvent = z.object({
  runId: z.string(),
  seq: z.number().int(),
  kind: RunEventKind,
  msg: z.string(),
  t: z.string(),
  data: z.unknown().optional(),
});
export type RunEvent = z.infer<typeof RunEvent>;

export const ToolCall = z.object({
  tool: z.string(),
  args: z.string(),
  meta: z.string().nullish(),
  ms: z.number().int(),
});
export type ToolCall = z.infer<typeof ToolCall>;

/**
 * M2 — one skill block as it was rendered into the prompt. `text` is exactly the
 * `<skill …>…</skill>` substring of the user message; `tokens` is filled in by
 * the server (tokenizer), 0 when unknown.
 */
export const PromptSkillBlock = z.object({
  skill_id: z.string(),
  name: z.string(),
  version: z.number().int(),
  type: z.string(),
  source: z.string(),
  text: z.string(),
  tokens: z.number().int(),
});
export type PromptSkillBlock = z.infer<typeof PromptSkillBlock>;

/**
 * M3 — the `## PR intent (derived)` section as rendered into the prompt.
 * `tokens`, `model` and `sources_used` are filled in by the server.
 */
export const PromptIntentBlock = z.object({
  text: z.string(),
  tokens: z.number().int(),
  confidence: z.string(),
  model: z.string().nullable(),
  sources_used: z.number().int(),
  missing: z.number().int(),
});
export type PromptIntentBlock = z.infer<typeof PromptIntentBlock>;

export const PromptAssembly = z.object({
  system: z.string(),
  /** The whole `## Skills / rules` section (kept for older consumers/traces). */
  skills: z.string().nullish(),
  /** M2 — one entry per skill block, in prompt order; absent on older traces. */
  skill_blocks: z.array(PromptSkillBlock).nullish(),
  memory: z.string().nullish(),
  specs: z.string().nullish(),
  /** Callers-of-changed-symbols digest (T1.3); null when absent. */
  callers: z.string().nullish(),
  /** Repo skeleton / map (T3); null when absent. Enables per-slot token
      attribution in the run trace. */
  repo_map: z.string().nullish(),
  /** PR author's description/body (truncated); null when absent. */
  pr_description: z.string().nullish(),
  /** M3 — the derived-intent section; absent when the review ran without intent. */
  intent_block: PromptIntentBlock.nullish(),
  user: z.string(),
});
export type PromptAssembly = z.infer<typeof PromptAssembly>;

export const MemoryPulled = z.object({
  pr: z.number().int().nullish(),
  text: z.string(),
});
export type MemoryPulled = z.infer<typeof MemoryPulled>;

export const RunStats = z.object({
  duration_ms: z.number().int(),
  tokens_in: z.number().int(),
  tokens_out: z.number().int(),
  findings: z.number().int(),
  grounding: z.string(),
  /** USD for the run (OpenRouter-reported or estimated). Nullish: traces
   *  persisted before cost tracking have no such field. */
  cost_usd: z.number().nullish(),
});
export type RunStats = z.infer<typeof RunStats>;

/** The single-document trace stored in `run_traces.trace`. */
export const RunTrace = z.object({
  config: z.object({
    agent: z.string(),
    version: z.string().nullish(),
    provider: z.string().nullish(),
    model: z.string(),
    pr: z.number().int().nullish(),
    source: z.enum(['local', 'ci']).default('local'),
  }),
  stats: RunStats,
  prompt_assembly: PromptAssembly,
  tool_calls: z.array(ToolCall),
  raw_output: z.string(),
  memory_pulled: z.array(MemoryPulled),
  specs_read: z.array(z.string()),
  log: z.array(RunLogLine),
  /** M3 — findings removed or collapsed by the intent scope filter. */
  scope_filter: z
    .object({
      hidden: z.array(
        z.object({
          title: z.string(),
          file: z.string(),
          start_line: z.number().int(),
          severity: z.string(),
        }),
      ),
      hidden_count: z.number().int(),
      collapsed_count: z.number().int(),
    })
    .nullish(),
  /** M3 — how the PR intent was obtained for this run. */
  intent: z
    .object({
      status: z.enum(['reused', 'classified', 'failed', 'none']),
      reason: z.string().nullish(),
    })
    .nullish(),
  /**
   * M5 — one entry per resolved project-context document, in prompt order;
   * absent when nothing resolved. `specs_read` holds the included paths.
   */
  project_context: z.array(ProjectContextEntry).nullish(),
});
export type RunTrace = z.infer<typeof RunTrace>;

/**
 * One row of a PR's run history (every agent_runs row, any status). Surfaced on
 * the PR page so runs — including FAILED ones with their error — survive reload.
 */
export const RunSummary = z.object({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: z.string().nullable(), // running | done | failed | cancelled
  error: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  tokens_in: z.number().int().nullable(),
  tokens_out: z.number().int().nullable(),
  findings_count: z.number().int().nullable(),
  grounding: z.string().nullable(),
  ran_at: z.string().nullable(),
  // Review outcome, denormalized onto the run row at completion (the timeline
  // has no FK to the review). score = the review's 0-100 score; blockers =
  // findings that trip the agent's gate. Null on failed/cancelled runs.
  score: z.number().int().nullable(),
  blockers: z.number().int().nullable(),
  /** USD for the run; null when unknown (failed/cancelled/legacy/unpriced). */
  cost_usd: z.number().nullable(),
});
export type RunSummary = z.infer<typeof RunSummary>;
