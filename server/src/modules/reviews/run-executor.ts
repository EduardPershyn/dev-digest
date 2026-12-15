import type {
  GitClient,
  LLMProvider,
  ProjectContextEntry,
  Provider,
  Review,
  RunTrace,
  UnifiedDiff,
} from '@devdigest/shared';
import {
  reviewPullRequest,
  countBlockers,
  renderContextBlock,
  type ContextDocInput,
} from '@devdigest/reviewer-core';
import { RunLogger } from '../../platform/run-logger.js';
import type { RunBus } from '../../platform/sse.js';
import type { RepoIntel } from '../repo-intel/types.js';
import type {
  AgentRecord,
  FindingRecord,
  PullRecord,
  RepoRecord,
  ReviewRecord,
} from '../_shared/records.js';
import type {
  IntentProvider,
  ProjectContextProvider,
  ProjectContextResolution,
  ResolvedSkill,
  ReviewIntent,
  ReviewStore,
  SkillResolver,
  TokenCounter,
} from './ports.js';
import { REVIEW_STRATEGY } from './constants.js';
import { taskLine } from './helpers.js';
import { loadDiff } from './diff-loader.js';

/** Thrown by a run when the user cancels it mid-flight (between map files). */
export class RunCancelledError extends Error {
  constructor() {
    super('Run cancelled');
    this.name = 'RunCancelledError';
  }
}

/** Minimal structured logger (pino-compatible: (obj, msg)) for runtime logs. */
export type Logger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
};

// A reduced "Review per file" — same schema as Review (the model returns a small
// Review per file; we merge findings + take the worst verdict / mean score).
/** M5 — what a run carries from project context: prompt docs + trace entries. */
type ResolvedProjectContext = {
  /** Included documents, in order (the `specs` prompt slot). */
  specs: ContextDocInput[];
  /** Trace entries (included + missing); null when nothing resolved → key absent. */
  entries: ProjectContextEntry[] | null;
  /** Paths actually added, in order. */
  specsRead: string[];
};

const NO_PROJECT_CONTEXT: ResolvedProjectContext = { specs: [], entries: null, specsRead: [] };

export type RunOutcome = {
  review: ReviewRecord;
  findings: FindingRecord[];
  grounding: string;
  raw: Review;
};

/**
 * Owns the background execution of queued agent runs (extracted from
 * ReviewService; behaviour unchanged). Loads the diff + intent once, then
 * map-reduces each agent, streaming events over the runBus and persisting each
 * review. Per-agent failures are isolated.
 */
/** Ports a review run needs — wired in routes.ts (via ReviewService). */
export interface ReviewRunDeps {
  store: ReviewStore;
  runBus: RunBus;
  /** Resolve an LLM provider by id (throws when its key isn't configured). */
  llm: (provider: Provider) => Promise<LLMProvider>;
  git: Pick<GitClient, 'diff'>;
  repoIntel: Pick<RepoIntel, 'getCallerSignatures' | 'getRepoMap' | 'getFileRank'>;
  /** M2 — the agent's enabled skills. Absent → no skills section (pre-M2 prompt). */
  skills?: SkillResolver;
  /** M2 — per-skill token counts in the trace. Absent → tokens recorded as 0. */
  tokens?: TokenCounter;
  /**
   * M3 — derived PR intent (reuse or reclassify in the shared pre-work).
   * Absent → no intent section, no scope filter (pre-M3 prompt and findings).
   */
  intent?: IntentProvider;
  /**
   * M5 — the agent's attached project-context documents, read from the clone.
   * Absent → no `## Project context` section (pre-M5 prompt and trace).
   */
  projectContext?: ProjectContextProvider;
}

export class ReviewRunExecutor {
  private readonly repo: ReviewStore;
  private readonly runBus: RunBus;

  constructor(private readonly deps: ReviewRunDeps) {
    this.repo = deps.store;
    this.runBus = deps.runBus;
  }

  /**
   * Background execution of the queued agent runs (NOT awaited by the route).
   * Loads the diff + intent once, then map-reduces each agent, streaming events
   * over the runBus and persisting each review. Per-agent failures are isolated.
   */
  async executeRuns(
    workspaceId: string,
    pull: PullRecord,
    repo: RepoRecord,
    jobs: { agent: AgentRecord; runId: string }[],
    logger?: Logger,
  ): Promise<void> {
    // ONE logger fanned out over every queued run: shared pre-work (diff +
    // intent) is streamed into each target agent's Live Log and persisted into
    // each run's trace. Per-agent work below narrows it to a single run.
    const runLog = new RunLogger(
      this.runBus,
      jobs.map((j) => j.runId),
      logger,
      { prId: pull.id },
    );

    // Pre-work failure (e.g. diff load) fails EVERY queued run. The error was
    // already emitted via runLog (fanned out → in each run's buffer); here we
    // mark the rows failed and persist the buffered log so it survives a reload.
    const failAll = async (msg: string) => {
      for (const { runId, agent } of jobs) {
        await this.repo
          .completeAgentRun(runId, {
            status: 'failed',
            durationMs: 0,
            tokensIn: 0,
            tokensOut: 0,
            findingsCount: 0,
            grounding: '0/0 passed',
            error: msg,
            costUsd: null,
          })
          .catch(() => undefined);
        await this.repo
          .saveRunTrace(runId, this.traceFromBuffer(runId, pull, agent, '0/0 passed'))
          .catch(() => undefined);
        this.runBus.complete(runId);
      }
    };

    let diff: UnifiedDiff;
    try {
      diff = await runLog.step('Loading PR diff', () => loadDiff(this.deps.git, this.repo, pull, repo), {
        kind: 'tool',
      });
    } catch (err) {
      runLog.error(`Failed to load PR diff: ${(err as Error).message}`);
      await failAll(`Failed to load PR diff: ${(err as Error).message}`);
      return;
    }
    runLog.info(`Diff ready — ${diff.files.length} changed file(s); starting ${jobs.length} agent run(s)`);

    // M3 — ONE intent resolution for every queued run, before agents fan out.
    // Never fails the runs: on error every agent reviews without intent.
    const intent = await this.resolveIntent(workspaceId, pull, repo, diff, runLog, logger);

    // SPEC-04 (S-3) — every agent's review starts at once; wait for all to settle. Each wrapper
    // catches its own failure, so one rejection never short-circuits the others (AC-16, AC-17).
    // Per-run state (bus buffer, trace, cancel flag) is keyed by run id, and `forRun` is stateless.
    await Promise.all(
      jobs.map(async ({ agent, runId }) => {
        const agentStart = Date.now();
        logger?.info(
          { runId, agent: agent.name, provider: agent.provider, model: agent.model, prId: pull.id },
          `review: agent "${agent.name}" started (${agent.provider}/${agent.model})`,
        );
        try {
          const outcome = await this.runOneAgent(workspaceId, pull, repo, diff, agent, runId, runLog, intent);
          logger?.info(
            {
              runId,
              agent: agent.name,
              findings: outcome.findings.length,
              grounding: outcome.grounding,
              durationMs: Date.now() - agentStart,
            },
            `review: agent "${agent.name}" done — ${outcome.findings.length} finding(s)`,
          );
        } catch (err) {
          // runOneAgent already persisted the failure/cancel (status + error +
          // trace) and completed the bus; here we only log at the run level.
          const cancelled = err instanceof RunCancelledError;
          logger?.[cancelled ? 'info' : 'error'](
            { runId, agent: agent.name, err: (err as Error).message, durationMs: Date.now() - agentStart },
            `review: agent "${agent.name}" ${cancelled ? 'cancelled' : 'failed'}`,
          );
        }
      }),
    );
  }

  /** Execute a single agent's review against a PR, streaming progress. */
  private async runOneAgent(
    workspaceId: string,
    pull: PullRecord,
    repo: RepoRecord,
    diff: UnifiedDiff,
    agent: AgentRecord,
    runId: string,
    parentLog: RunLogger,
    intent: ReviewIntent | null = null,
  ): Promise<RunOutcome> {
    const start = Date.now();
    // Narrow the fanned-out pre-work logger to THIS run; the shared diff/intent
    // events are already in this run's buffer, so the persisted trace below
    // (built from the buffer) includes them too.
    const runLog = parentLog.forRun(runId, { agent: agent.name });

    runLog.info(`Starting review with agent "${agent.name}" (${agent.provider}/${agent.model})`);

    // M5 — held outside the try so a failed/cancelled run's trace keeps the
    // entries once resolution ran (AC-21); before it, they stay empty (EC-17).
    let projectContext: ResolvedProjectContext = NO_PROJECT_CONTEXT;

    try {
      // Resolve the agent's LLM provider. (deps.llm throws if the provider
      // key is missing — caught below and persisted as a failed run.)
      const llm = await runLog.step(
        `Resolving ${agent.provider} provider`,
        () => this.deps.llm(agent.provider as Provider),
        { kind: 'tool' },
      );

      // Per-agent repo-intel toggle (Agent editor). When an agent opts out we
      // skip all enrichment entirely so its prompt is identical to the
      // repo-intel-off baseline — independent of the global REPO_INTEL_ENABLED
      // flag, which still gates the facade internally.
      const repoIntelOn = agent.repoIntel !== false;
      if (!repoIntelOn) runLog.info('Repo intel disabled for this agent — skipping context enrichment');

      // T1.3 — callers-in-prompt. Best-effort: when repo-intel is off the facade
      // returns []; we omit the section and behavior is identical to the
      // pre-T1.3 prompt (acceptance #10).
      const callersDigest = repoIntelOn
        ? await this.buildCallersDigest(pull.repoId, diff, runLog)
        : undefined;

      // T3 — repo skeleton + "changed files are top-5%" framing. Both best-
      // effort: when repo-intel is off / unindexed the facade degrades and the
      // prompt is identical to the pre-T3 shape.
      const repoMap = repoIntelOn ? await this.buildRepoMapDigest(pull.repoId, runLog) : undefined;
      const rankNote = repoIntelOn ? await this.buildRankNote(pull.repoId, diff, runLog) : '';

      const task = taskLine(pull) + rankNote;

      // M2 — skills: only links that are enabled on this agent AND whose skill
      // is enabled globally, in link order. Each becomes its own prompt block.
      const skills = await this.resolveSkills(workspaceId, agent, runLog);

      // M5 — attached project-context documents (agent's, then its enabled
      // skills'), read whole from the clone. Zero model calls (AC-17).
      projectContext = await this.resolveProjectContext(workspaceId, agent, repo, runLog);
      const specs = projectContext.specs;

      // ---- Engine: assemble → single-pass → grounding -----------------------
      // The pure review pipeline lives in @devdigest/reviewer-core (shared with
      // the CI runner). The service owns only I/O: repo-intel context resolution
      // above, and persistence + observability below.
      const outcome = await reviewPullRequest({
        systemPrompt: agent.systemPrompt,
        model: agent.model,
        diff,
        llm,
        // Per-agent review strategy (configured in the Agent editor); falls back
        // to the studio default. single-pass = whole diff in one call.
        strategy: agent.strategy ?? REVIEW_STRATEGY,
        // T1.3 — pass the callers digest only when we built one. assemblePrompt
        // omits the section when this is empty/undefined.
        ...(callersDigest ? { callers: callersDigest } : {}),
        // T3 — repo skeleton, same omit-when-empty contract.
        ...(repoMap ? { repoMap } : {}),
        // M2 — omitted when empty, so a skill-less agent's prompt is unchanged.
        ...(skills.length > 0 ? { skills } : {}),
        // M5 — omitted when no document was read, so the prompt is unchanged (AC-16).
        ...(specs.length > 0 ? { specs } : {}),
        // PR author's description/body — untrusted; assemblePrompt wraps +
        // truncates it. Omitted when the PR has no body.
        ...(pull.body ? { prDescription: pull.body } : {}),
        // M3 — derived intent (untrusted); omitted when unavailable, so the
        // prompt and findings are exactly the pre-M3 ones.
        ...(intent?.intent ? { intent: intent.intent.block } : {}),
        task,
        sessionId: `${repo.owner}/${repo.name}#${pull.number}:${agent.name}`,
        onEvent: (e) => runLog.event(e.kind, e.msg, e.data),
        checkCancelled: () => {
          if (this.runBus.isCancelled(runId)) throw new RunCancelledError();
        },
      });
      const { tokensIn, tokensOut, costUsd, grounding } = outcome;

      const keptFindings = outcome.review.findings;

      // ---- Persist review + findings ----------------------------------------
      const review = await this.repo.insertReview({
        workspaceId,
        prId: pull.id,
        agentId: agent.id,
        runId,
        kind: 'review',
        verdict: outcome.review.verdict,
        summary: outcome.review.summary,
        score: outcome.review.score,
        model: agent.model,
      });
      const findingRows = await this.repo.insertFindings(review.id, keptFindings);
      runLog.result(`Persisted review ${review.id} with ${findingRows.length} finding(s)`);

      // Mark the commit this review ran against so the PR list can tell
      // reviewed / needs-review (head moved) / stale apart.
      await this.repo.markReviewed(pull.id, pull.headSha);

      const durationMs = Date.now() - start;

      // Deterministic blocker count (severity ≥ the agent's gate) — the signal
      // the timeline colors on, NOT the model's self-reported verdict.
      const blockers = countBlockers(keptFindings, agent.ciFailOn);

      // ---- Observability: agent_runs + ONE run_traces document --------------
      await this.repo.completeAgentRun(runId, {
        status: 'done',
        durationMs,
        tokensIn,
        tokensOut,
        findingsCount: findingRows.length,
        grounding,
        score: outcome.review.score,
        blockers,
        error: null,
        costUsd,
      });

      const trace: RunTrace = {
        config: {
          agent: agent.name,
          version: String(agent.version),
          provider: agent.provider,
          model: agent.model,
          pr: pull.number,
          source: 'local',
        },
        stats: {
          duration_ms: durationMs,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          findings: findingRows.length,
          grounding,
          cost_usd: costUsd,
        },
        prompt_assembly: this.withIntentBlock(this.withSkillTokens(outcome.assembly), intent),
        tool_calls: outcome.chunks.map((c) => ({
          tool: 'review_file',
          args: c.label,
          meta: outcome.mode,
          ms: Math.round(durationMs / Math.max(outcome.chunks.length, 1)),
        })),
        raw_output: outcome.raw,
        memory_pulled: [],
        specs_read: projectContext.specsRead,
        // Persisted log = the run's FULL event buffer (incl. shared pre-work:
        // diff load + intent), not just events recorded inside this method.
        log: runLog.logFor(runId),
        ...(intent ? { intent: { status: intent.status, reason: intent.reason } } : {}),
        ...(projectContext.entries ? { project_context: projectContext.entries } : {}),
        ...(outcome.scope
          ? {
              scope_filter: {
                hidden: outcome.scope.hidden.map((f) => ({
                  title: f.title,
                  file: f.file,
                  start_line: f.start_line,
                  severity: f.severity,
                })),
                hidden_count: outcome.scope.hidden.length,
                collapsed_count: outcome.scope.collapsedCount,
              },
            }
          : {}),
      };
      runLog.info('Run complete; trace persisted');
      await this.repo.saveRunTrace(runId, trace);
      this.runBus.complete(runId);

      return { review, findings: findingRows, grounding, raw: outcome.review };
    } catch (err) {
      // Failure/cancel: persist status + the error text + the log-so-far so the
      // run (and WHY it failed) is visible on the UI after a reload.
      const cancelled = err instanceof RunCancelledError;
      const status = cancelled ? 'cancelled' : 'failed';
      const msg = cancelled ? 'Cancelled by user' : (err as Error).message;
      runLog.error(cancelled ? 'Run cancelled by user' : `Run failed: ${msg}`);
      await this.repo
        .completeAgentRun(runId, {
          status,
          durationMs: Date.now() - start,
          tokensIn: 0,
          tokensOut: 0,
          findingsCount: 0,
          grounding: '0/0 passed',
          error: msg,
          costUsd: null,
        })
        .catch(() => undefined);
      await this.repo
        .saveRunTrace(
          runId,
          this.traceFromBuffer(
            runId,
            pull,
            agent,
            '0/0 passed',
            Date.now() - start,
            intent,
            projectContext,
          ),
        )
        .catch(() => undefined);
      this.runBus.complete(runId);
      throw err;
    }
  }

  /** M2 — resolve the agent's enabled skills; a lookup failure degrades to none. */
  private async resolveSkills(
    workspaceId: string,
    agent: AgentRecord,
    runLog: RunLogger,
  ): Promise<ResolvedSkill[]> {
    if (!this.deps.skills) return [];
    try {
      const skills = await this.deps.skills.enabledForAgent(workspaceId, agent.id);
      runLog.info(
        skills.length > 0
          ? `skills: ${skills.length} attached (${skills.map((s) => s.name).join(', ')})`
          : 'skills: none enabled for this agent',
      );
      return skills;
    } catch (err) {
      runLog.info(`skills: lookup failed — reviewing without skills (${(err as Error).message})`);
      return [];
    }
  }

  /**
   * M5 — resolve the agent's project-context documents for the PR's repository.
   * Never fails the run: not cloned, a lookup error or an unreadable path only
   * writes a Live Log line. Every readable document is added whole (R19).
   */
  private async resolveProjectContext(
    workspaceId: string,
    agent: AgentRecord,
    repo: RepoRecord,
    runLog: RunLogger,
  ): Promise<ResolvedProjectContext> {
    const provider = this.deps.projectContext;
    if (!provider) return NO_PROJECT_CONTEXT;
    let res: ProjectContextResolution;
    try {
      res = await provider.forReview(workspaceId, agent.id, repo);
    } catch (err) {
      runLog.info(`project context: lookup failed — ${(err as Error).message}`);
      return NO_PROJECT_CONTEXT;
    }
    if (res.status === 'not_cloned') {
      runLog.info('project context: skipped — repository not cloned');
      return NO_PROJECT_CONTEXT;
    }
    const meta = (d: { path: string; type: ProjectContextEntry['type']; source: string }) => ({
      path: d.path,
      type: d.type,
      source: d.source,
    });
    const specs: ContextDocInput[] = [];
    const entries: ProjectContextEntry[] = [];
    let total = 0;
    for (const doc of res.docs) {
      if (doc.text === null) {
        runLog.info(`project context: ${doc.path} is missing or unreadable — skipped`);
        entries.push({ ...meta(doc), tokens: 0, status: 'missing', text: null });
        continue;
      }
      const input = { path: doc.path, text: doc.text };
      const block = renderContextBlock(input);
      const tokens = this.deps.tokens ? this.deps.tokens.count(block) : 0;
      total += tokens;
      specs.push(input);
      entries.push({ ...meta(doc), tokens, status: 'included', text: block });
    }
    // Nothing attached for this repository → no line (the prompt is unchanged too, AC-16).
    if (entries.length > 0) {
      runLog.info(`project context: ${specs.length} document(s), ≈${total} tokens`);
    }
    return {
      specs,
      entries: entries.length > 0 ? entries : null,
      specsRead: specs.map((d) => d.path),
    };
  }

  /**
   * M3 — resolve the PR intent once for all queued runs, with a Live Log line.
   * Returns null when no intent provider is wired (pre-M3 behaviour).
   */
  private async resolveIntent(
    workspaceId: string,
    pull: PullRecord,
    repo: RepoRecord,
    diff: UnifiedDiff,
    runLog: RunLogger,
    logger?: Logger,
  ): Promise<ReviewIntent | null> {
    const provider = this.deps.intent;
    if (!provider) return null;
    let res: ReviewIntent;
    try {
      res = await runLog.step(
        'Resolving PR intent',
        () => provider.forReview(workspaceId, pull, repo, diff, logger),
        { kind: 'tool' },
      );
    } catch (err) {
      // The port must not throw; degrade anyway so a bug can't break the runs.
      res = { status: 'failed', reason: (err as Error).message, intent: null };
    }
    const i = res.intent;
    if (res.status === 'reused' && i) {
      runLog.info(`intent: reused (${i.confidence}, ${i.sourcesUsed} sources, ${i.missing} missing)`);
    } else if (res.status === 'classified' && i) {
      const cost = i.costUsd == null ? '$?' : `$${i.costUsd.toFixed(4)}`;
      runLog.info(
        `intent: classified with ${i.model ?? 'unknown model'} (${i.tokensIn ?? '?'} tokens in, ${cost})`,
      );
    } else {
      runLog.info(`intent: unavailable — reviewing without intent (${res.reason ?? 'unknown error'})`);
    }
    return res;
  }

  /** M3 — fill the intent block's token count, model and sources (the engine leaves them empty). */
  private withIntentBlock(
    assembly: RunTrace['prompt_assembly'],
    intent: ReviewIntent | null,
  ): RunTrace['prompt_assembly'] {
    const block = assembly.intent_block;
    if (!block || !intent?.intent) return assembly;
    return {
      ...assembly,
      intent_block: {
        ...block,
        tokens: this.deps.tokens ? this.deps.tokens.count(block.text) : 0,
        model: intent.intent.model,
        sources_used: intent.intent.sourcesUsed,
        missing: intent.intent.missing,
      },
    };
  }

  /** M2 — fill each skill block's token count (the engine leaves it 0). */
  private withSkillTokens(assembly: RunTrace['prompt_assembly']): RunTrace['prompt_assembly'] {
    const counter = this.deps.tokens;
    if (!counter || !assembly.skill_blocks) return assembly;
    return {
      ...assembly,
      skill_blocks: assembly.skill_blocks.map((b) => ({ ...b, tokens: counter.count(b.text) })),
    };
  }

  /**
   * Build a compact "Callers of changed symbols" digest for the prompt.
   *
   * Returns `undefined` when nothing should be added (flag off, no callers
   * found, or repo-intel errors) — `reviewPullRequest` omits the section in
   * that case (acceptance #10: flag off → identical prompt).
   *
   * Compact format: one bullet per caller, grouped by file. Trimmed (limit 10
   * rows per `getCallerSignatures` call) so the section stays under ~600
   * tokens even on heavy PRs.
   */
  private async buildCallersDigest(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return undefined;
    let rows;
    try {
      rows = await this.deps.repoIntel.getCallerSignatures(repoId, changedFiles, 10);
    } catch (err) {
      // Never let an enrichment break the run — surface only as a Live Log info.
      runLog.info(`callers digest: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
    if (rows.length === 0) return undefined;

    const byFile = new Map<string, string[]>();
    for (const r of rows) {
      const lines = byFile.get(r.file) ?? [];
      lines.push(`- \`${r.symbol}\` — ${r.signature}`);
      byFile.set(r.file, lines);
    }
    const out: string[] = [];
    for (const [file, lines] of byFile) {
      out.push(`### ${file}`);
      out.push(...lines);
    }
    runLog.info(`callers digest: ${rows.length} caller signature(s) attached`);
    return out.join('\n');
  }

  /**
   * T3 — fetch the cached repo skeleton for the prompt's `## Repo skeleton`
   * slot. Returns `undefined` when repo-intel is off / the repo isn't indexed
   * (the facade degrades), so the prompt stays identical to the pre-T3 shape.
   */
  private async buildRepoMapDigest(
    repoId: string,
    runLog: RunLogger,
  ): Promise<string | undefined> {
    try {
      const map = await this.deps.repoIntel.getRepoMap(repoId);
      if (map.degraded || map.text.trim().length === 0) return undefined;
      runLog.info(`repo map: ${map.tokens} token(s) attached (cached=${map.cached})`);
      return map.text;
    } catch (err) {
      runLog.info(`repo map: repoIntel failed — ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * T3 — a one-line "N of M changed files are in the top 5% most-depended-on"
   * note appended to the task framing, so the model prioritises hot core files.
   * Empty string when repo-intel is off / no changed file is hot.
   */
  private async buildRankNote(
    repoId: string,
    diff: UnifiedDiff,
    runLog: RunLogger,
  ): Promise<string> {
    const changedFiles = diff.files.map((f) => f.path);
    if (changedFiles.length === 0) return '';
    try {
      const ranks = await this.deps.repoIntel.getFileRank(repoId, changedFiles);
      if (ranks.length === 0) return '';
      const hot = ranks.filter((r) => r.percentile >= 95);
      if (hot.length === 0) return '';
      runLog.info(`file rank: ${hot.length}/${changedFiles.length} changed file(s) in top 5%`);
      return `\n\n${hot.length} of ${changedFiles.length} changed file(s) are in the top 5% most-depended-on (high blast risk) — prioritise their correctness.`;
    } catch {
      return '';
    }
  }

  /**
   * A minimal RunTrace whose `log` is the run's full SSE buffer — persisted on
   * failure/cancel (and pre-work failures) so the events (and WHY it failed)
   * survive a reload, not just the in-memory stream.
   */
  private traceFromBuffer(
    runId: string,
    pull: PullRecord,
    agent: AgentRecord,
    grounding: string,
    durationMs = 0,
    intent: ReviewIntent | null = null,
    projectContext: ResolvedProjectContext = NO_PROJECT_CONTEXT,
  ): RunTrace {
    return {
      config: {
        agent: agent.name,
        version: String(agent.version),
        provider: agent.provider,
        model: agent.model,
        pr: pull.number,
        source: 'local',
      },
      stats: { duration_ms: durationMs, tokens_in: 0, tokens_out: 0, findings: 0, grounding, cost_usd: null },
      prompt_assembly: { system: agent.systemPrompt, skills: null, memory: null, specs: null, user: '' },
      tool_calls: [],
      raw_output: '',
      memory_pulled: [],
      specs_read: projectContext.specsRead,
      log: this.runBus.buffer(runId).map((e) => ({ t: e.t, kind: e.kind, msg: e.msg })),
      ...(intent ? { intent: { status: intent.status, reason: intent.reason } } : {}),
      ...(projectContext.entries ? { project_context: projectContext.entries } : {}),
    };
  }
}
