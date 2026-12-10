import { z } from 'zod';
import { EvalRunConfig, EvalSnapshotCase, type LLMProvider } from '@devdigest/shared';
import { reviewPullRequest } from '@devdigest/reviewer-core';
import { parseUnifiedDiff } from '../../platform/diff-parser.js';
import type { WarnLogger } from '../_shared/ports.js';
import { aggregateRun, evalReviewInput, runCost, scoreCase } from './helpers.js';
import type {
  EvalLlmResolver,
  EvalRunExecutionStore,
  EvalRunner,
  NewEvalRunResult,
} from './ports.js';

/**
 * SPEC-03 — runs one queued eval run in the background (AC-14 – AC-21). Each snapshot case is
 * reviewed once with the run's configuration through the PR-review engine (prompt assembly,
 * structured output, grounding gate), then scored mechanically.
 *
 * Reads ONLY the run row (its own snapshot + config): the store port has no case-reading method,
 * so editing or deleting a case mid-run cannot change it (AC-16). Writes only `eval_runs` and
 * `eval_run_results` — never `reviews`, `findings` or `agent_runs`, and no PR state (AC-17).
 */

export interface EvalExecutorDeps {
  runs: EvalRunExecutionStore;
  llm: EvalLlmResolver;
  /** Milliseconds clock (injected so durations are deterministic in tests). */
  now?: () => number;
  log?: WarnLogger;
}

const Snapshot = z.array(EvalSnapshotCase);

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class EvalRunExecutor implements EvalRunner {
  constructor(private deps: EvalExecutorDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Never throws: any failure ends the run `failed` with the reason. */
  async execute(runId: string): Promise<void> {
    const startedAt = this.now();
    try {
      await this.run(runId, startedAt);
    } catch (err) {
      this.deps.log?.warn({ runId, err: message(err) }, 'eval run failed unexpectedly');
      await this.deps.runs
        .completeRun(runId, {
          status: 'failed',
          error: message(err),
          metrics: null,
          costUsd: null,
          durationMs: this.now() - startedAt,
        })
        .catch(() => undefined);
    }
  }

  private async run(runId: string, startedAt: number): Promise<void> {
    const { runs } = this.deps;
    const row = await runs.loadForExecution(runId);
    if (!row || row.status !== 'queued') return;
    const config = EvalRunConfig.parse(row.config);
    const snapshot = Snapshot.parse(row.snapshot);
    await runs.markRunning(runId);

    // AC-21: no usable provider (e.g. no API key) → failed, no case results.
    let llm: LLMProvider;
    try {
      llm = await this.deps.llm(config.provider);
    } catch (err) {
      await runs.completeRun(runId, {
        status: 'failed',
        error: message(err),
        metrics: null,
        costUsd: null,
        durationMs: this.now() - startedAt,
      });
      return;
    }

    const results: NewEvalRunResult[] = [];
    for (const c of snapshot) {
      const caseStart = this.now();
      let result: NewEvalRunResult;
      try {
        const diff = parseUnifiedDiff(c.diff);
        const outcome = await reviewPullRequest({ ...evalReviewInput(config, c, diff), llm });
        const kept = outcome.review.findings;
        const score = scoreCase(c.expectations, kept, outcome.dropped);
        result = {
          case_id: c.case_id,
          case_name: c.name,
          status: 'scored',
          error: null,
          kept,
          dropped: outcome.dropped,
          metrics: score.metrics,
          passed: score.passed,
          cost_usd: outcome.costUsd,
          duration_ms: this.now() - caseStart,
          tokens_in: outcome.tokensIn,
          tokens_out: outcome.tokensOut,
        };
      } catch (err) {
        // AC-20: a failed model call or schema → this case is `error`; the run goes on.
        result = {
          case_id: c.case_id,
          case_name: c.name,
          status: 'error',
          error: message(err),
          kept: [],
          dropped: [],
          metrics: scoreCase(c.expectations, [], []).metrics,
          passed: false,
          cost_usd: null,
          duration_ms: this.now() - caseStart,
          tokens_in: null,
          tokens_out: null,
        };
      }
      await runs.insertResult(runId, result);
      results.push(result);
    }

    // AC-20a: done with metrics over the scored cases, or failed when none was scored.
    const metrics = aggregateRun(results);
    const firstError = results.find((r) => r.status === 'error')?.error ?? null;
    const done = metrics.cases_scored > 0;
    await runs.completeRun(runId, {
      status: done ? 'done' : 'failed',
      error: done ? null : (firstError ?? 'no case was scored'),
      metrics,
      costUsd: runCost(results),
      durationMs: this.now() - startedAt,
    });
  }
}
