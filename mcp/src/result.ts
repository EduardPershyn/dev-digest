import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Finding, RunResult, Severity } from './api.js';
import { ToolError, errorText } from './errors.js';

/** Mapping of API data to what the tools return. */

export const MAX_FINDINGS = 20;

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

export const RunOutput = z.object({
  run_id: z.string(),
  status: z.enum(['done', 'running']),
  agent: z.string().nullable(),
  verdict: z.string().nullable(),
  score: z.number().nullable(),
  summary: z.string().nullable(),
  // Null while running, so an unfinished run never reads as "0 findings".
  counts: z
    .object({ critical: z.number(), warning: z.number(), suggestion: z.number() })
    .nullable(),
  findings: z.array(
    z.object({
      severity: z.string(),
      category: z.string(),
      title: z.string(),
      file: z.string(),
      lines: z.string(),
      rationale: z.string(),
      suggestion: z.string().optional(),
      kind: z.string().optional(),
    }),
  ),
  omitted: z.number(),
  dismissed: z.number(),
  note: z.string().optional(),
});
export type RunOutput = z.infer<typeof RunOutput>;

export interface RunOutputOptions {
  minSeverity?: Severity | undefined;
  notes?: string[];
}

/** A completed run. Throws unless it is `done` with a stored review. */
export function doneOutput(run: RunResult, options: RunOutputOptions = {}): RunOutput {
  const review = run.status === 'done' ? run.review : null;
  if (!review) throw noResult(run);

  const open = review.findings.filter((f) => f.dismissed_at === null).sort(bySeverity);
  const minRank = SEVERITY_RANK[options.minSeverity ?? 'SUGGESTION'];
  const wanted = open.filter((f) => SEVERITY_RANK[f.severity] <= minRank);
  const shown = wanted.slice(0, MAX_FINDINGS);
  const count = (severity: Severity) => open.filter((f) => f.severity === severity).length;

  return {
    run_id: run.run_id,
    status: 'done',
    agent: run.agent_name,
    verdict: review.verdict,
    score: review.score,
    summary: review.summary,
    counts: {
      critical: count('CRITICAL'),
      warning: count('WARNING'),
      suggestion: count('SUGGESTION'),
    },
    findings: shown.map(toFinding),
    omitted: wanted.length - shown.length,
    dismissed: review.findings.length - open.length,
    ...noteOf(options.notes),
  };
}

/** A run still in flight: no result yet, and the note says so. */
export function runningOutput(
  run: { run_id: string; agent_name: string | null },
  notes: string[] = [],
): RunOutput {
  return {
    run_id: run.run_id,
    status: 'running',
    agent: run.agent_name,
    verdict: null,
    score: null,
    summary: null,
    counts: null,
    findings: [],
    omitted: 0,
    dismissed: 0,
    ...noteOf([
      ...notes,
      `No result yet, draw no conclusion. Call get_findings with run_id ${run.run_id} later.`,
    ]),
  };
}

/** Why a finished run has nothing to return — never an empty "clean" result. */
function noResult(run: RunResult): ToolError {
  if (run.status === 'done') {
    return new ToolError(
      `Run ${run.run_id} is done but has no stored review (it may have been deleted).`,
      'This is not a clean result. Call run_agent_on_pr to review the PR again.',
    );
  }
  return new ToolError(
    `Run ${run.run_id} ended as "${run.status ?? 'unknown'}"${run.error ? `: ${run.error}` : ''}.`,
    'It has no findings to report and is not a clean result. Tell the user why, and call run_agent_on_pr only if they want a new run.',
  );
}

function toFinding(f: Finding): RunOutput['findings'][number] {
  return {
    severity: f.severity,
    category: f.category,
    title: f.title,
    file: f.file,
    lines: f.start_line === f.end_line ? `${f.start_line}` : `${f.start_line}-${f.end_line}`,
    rationale: f.rationale,
    ...(f.suggestion ? { suggestion: f.suggestion } : {}),
    ...(f.kind && f.kind !== 'finding' ? { kind: f.kind } : {}),
  };
}

/** Most severe first; the API returns findings in no fixed order. */
function bySeverity(a: Finding, b: Finding): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    (a.file < b.file ? -1 : a.file > b.file ? 1 : a.start_line - b.start_line)
  );
}

function noteOf(notes: string[] = []): { note?: string } {
  return notes.length > 0 ? { note: notes.join(' ') } : {};
}

// ---- Tool results -----------------------------------------------------------------

/**
 * Run a tool body. Success puts the data in `structuredContent` only (no text copy, owner's
 * decision 2026-12-01); any failure becomes an `isError` result whose text names the next step.
 */
export async function toolResult(
  body: () => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  try {
    return { content: [], structuredContent: await body() };
  } catch (err) {
    return { content: [{ type: 'text', text: errorText(err) }], isError: true };
  }
}
