import {
  BriefModelOutput,
  PrBrief,
  type BlastRadius,
  type BlastRadiusResponse,
  type BriefFacts,
  type BriefSourceFact,
  type Intent,
  type PrBriefResponse,
  type PrIntentRecord,
  type StructuredResult,
} from '@devdigest/shared';
import { AppError, ConflictError, ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import type { PullRecord, RepoRecord } from '../_shared/records.js';
import {
  BRIEF_INPUT_BUDGET,
  BRIEF_MAX_RETRIES,
  BRIEF_SCHEMA_NAME,
  BRIEF_TEMPERATURE,
  BRIEF_TIMEOUT_MS,
} from './constants.js';
import {
  blastFact,
  buildAllow,
  fitToBudget,
  groundOutput,
  intentFact,
  issuesFromSources,
  mergeDocPaths,
  toBriefFile,
  toResponse,
  type BriefDoc,
} from './helpers.js';
import type {
  BlastReader,
  BriefLogger,
  BriefModel,
  BriefStore,
  ContextDocs,
  IntentReader,
  TokenCounter,
} from './ports.js';

/**
 * M5 — PR Brief use cases (specs/M5-pr-brief.md):
 *  - `get`       the stored brief + `stale`, one PR lookup and one row read; no
 *                model, GitHub or fact recomputation (AC-17).
 *  - `generate`  gather already-computed facts, make ONE `completeStructured`
 *                call with the `risk_brief` model, ground the output in the PR's
 *                files and Blast map, store it (AC-9). A failure stores nothing.
 * Concurrent generations of one PR share a single in-flight promise (AC-21).
 */
export interface BriefServiceDeps {
  store: BriefStore;
  intent: IntentReader;
  blast: BlastReader;
  docs: ContextDocs;
  model: BriefModel;
  tokens: TokenCounter;
  /** The brief system prompt (src/prompts/brief.system.md). */
  systemPrompt: () => Promise<string>;
}

interface SpecsResult {
  docs: BriefDoc[];
  fact: BriefFacts['specs'];
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class BriefService {
  /** Per-PR in-flight generation (single local process). */
  private readonly inflight = new Map<string, Promise<PrBriefResponse>>();

  constructor(private readonly deps: BriefServiceDeps) {}

  async get(workspaceId: string, prId: string): Promise<PrBriefResponse> {
    const { pull } = await this.requirePull(workspaceId, prId);
    return toResponse((await this.deps.store.get(prId)) ?? null, pull);
  }

  async generate(workspaceId: string, prId: string, log: BriefLogger): Promise<PrBriefResponse> {
    const { pull, repo } = await this.requirePull(workspaceId, prId);
    const files = await this.deps.store.getPrFiles(prId);
    if (files.length === 0) {
      throw new ConflictError(
        'This pull request has no stored files yet: open it to load its details, then generate the brief',
      );
    }
    const running = this.inflight.get(prId);
    if (running) return running;
    const promise = this.run(workspaceId, pull, repo, files, log).finally(() => {
      this.inflight.delete(prId);
    });
    this.inflight.set(prId, promise);
    return promise;
  }

  private async run(
    workspaceId: string,
    pull: PullRecord,
    repo: RepoRecord,
    files: Awaited<ReturnType<BriefStore['getPrFiles']>>,
    log: BriefLogger,
  ): Promise<PrBriefResponse> {
    const started = Date.now();
    const [intentRes, blastRes, specs, model, system] = await Promise.all([
      this.deps.intent.get(workspaceId, pull.id).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))),
      this.deps.blast.forPull(workspaceId, pull.id, log).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))),
      this.specs(workspaceId, repo),
      this.deps.model.resolve(workspaceId),
      this.deps.systemPrompt(),
    ]);

    const iFact: BriefSourceFact =
      intentRes instanceof Error ? { status: 'unavailable', reason: 'error' } : intentFact(intentRes);
    const intent: PrIntentRecord | null =
      iFact.status === 'used' && !(intentRes instanceof Error) ? intentRes : null;
    const bFact = blastFact(blastRes);
    const blast: BlastRadius | null =
      bFact.status !== 'unavailable' && !(blastRes instanceof Error) ? pickBlast(blastRes) : null;

    const briefFiles = files.map(toBriefFile);
    const fitted = fitToBudget(
      {
        system,
        prNumber: pull.number,
        title: pull.title,
        body: pull.body,
        intent: intent
          ? {
              summary: intent.summary,
              in_scope: intent.in_scope,
              out_of_scope: intent.out_of_scope,
              confidence: intent.confidence,
            }
          : null,
        intentFact: iFact,
        issues: intent ? issuesFromSources(intent.sources) : [],
        blast,
        blastFact: bFact,
        files: briefFiles,
        filesOmitted: 0,
        docs: specs.docs,
      },
      (text) => this.deps.tokens.count(text),
      BRIEF_INPUT_BUDGET,
    );

    let result: StructuredResult<BriefModelOutput>;
    try {
      result = await model.llm.completeStructured({
        model: model.model,
        schema: BriefModelOutput,
        schemaName: BRIEF_SCHEMA_NAME,
        messages: fitted.messages,
        maxRetries: BRIEF_MAX_RETRIES,
        temperature: BRIEF_TEMPERATURE,
        timeoutMs: BRIEF_TIMEOUT_MS,
        requireParameters: true,
        sessionId: `brief:${repo.fullName}#${pull.number}`,
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new ExternalServiceError(`Brief model call failed: ${errorMessage(err)}`);
    }
    const parsed = BriefModelOutput.safeParse(result.data);
    if (!parsed.success) {
      throw new ExternalServiceError('The brief model returned an invalid response', {
        issues: parsed.error.issues.slice(0, 5),
      });
    }

    const grounded = groundOutput(parsed.data, buildAllow(briefFiles, blast));
    const intentSnapshot: Intent | null = intent
      ? { summary: intent.summary, in_scope: intent.in_scope, out_of_scope: intent.out_of_scope }
      : null;
    const brief = PrBrief.parse({
      summary: grounded.summary,
      risks: { risks: grounded.risks },
      review_focus: grounded.review_focus,
      history: { history: [] },
      intent: intentSnapshot,
      blast,
      head_sha: pull.headSha,
      generated_at: new Date().toISOString(),
      provider: model.provider,
      model: result.model,
      usage: {
        input_tokens: fitted.inputTokens,
        tokens_in: result.tokensIn,
        tokens_out: result.tokensOut,
        cost_usd: result.costUsd,
      },
      facts: {
        intent: iFact,
        blast: bFact,
        specs: specs.fact,
        shortened: fitted.shortened,
        files_omitted: fitted.filesOmitted,
        dropped: grounded.dropped,
        lines_snapped: grounded.lines_snapped,
      },
    } satisfies PrBrief);
    await this.deps.store.upsert(pull.id, brief);

    // ONE structured line; counts and statuses only, never PR or document text.
    const sources = { intent: iFact.status, blast: bFact.status, specs: specs.fact.status };
    log.info(
      {
        prId: pull.id,
        provider: model.provider,
        model: result.model,
        input_tokens: fitted.inputTokens,
        model_calls: 1,
        sources,
        sources_used: Object.entries(sources)
          .filter(([, s]) => s !== 'unavailable')
          .map(([k]) => k),
        specs_read: specs.fact.paths.length,
        dropped: grounded.dropped,
        lines_snapped: grounded.lines_snapped,
        shortened: fitted.shortened.map((s) => s.source),
        files_omitted: fitted.filesOmitted,
        usage: { tokens_in: result.tokensIn, tokens_out: result.tokensOut, cost_usd: result.costUsd },
        duration_ms: Date.now() - started,
      },
      'pr brief',
    );
    return { brief, stale: false };
  }

  /** Documents of every enabled agent (and its enabled skills), each path once (R18, EC-4). */
  private async specs(workspaceId: string, repo: RepoRecord): Promise<SpecsResult> {
    const unavailable = (reason: string, missing: string[] = []): SpecsResult => ({
      docs: [],
      fact: { status: 'unavailable', reason, paths: [], missing },
    });
    try {
      const agentIds = await this.deps.store.enabledAgentIds(workspaceId);
      const resolutions = await Promise.all(
        agentIds.map((id) => this.deps.docs.forReview(workspaceId, id, repo)),
      );
      if (resolutions.length > 0 && resolutions.every((r) => r.status === 'not_cloned')) {
        return unavailable('not_cloned');
      }
      const { docs, missing } = mergeDocPaths(
        resolutions.flatMap((r) => (r.status === 'ok' ? [r.docs] : [])),
      );
      if (docs.length === 0 && missing.length === 0) return unavailable('none');
      if (docs.length === 0) return unavailable('missing', missing);
      return {
        docs,
        fact: {
          status: missing.length > 0 ? 'partial' : 'used',
          reason: missing.length > 0 ? 'missing' : null,
          paths: docs.map((d) => d.path),
          missing,
        },
      };
    } catch {
      return unavailable('error');
    }
  }

  private async requirePull(
    workspaceId: string,
    prId: string,
  ): Promise<{ pull: PullRecord; repo: RepoRecord }> {
    const found = await this.deps.store.getPullWithRepo(workspaceId, prId);
    if (!found) throw new NotFoundError('Pull request not found');
    return found;
  }
}

/** The BlastRadius part of the route response (what the model saw). */
function pickBlast(res: BlastRadiusResponse): BlastRadius {
  return { changed_symbols: res.changed_symbols, downstream: res.downstream, summary: res.summary };
}
