import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type {
  Review,
  RunTrace,
  StructuredRequest,
  StructuredResult,
  UnifiedDiff,
} from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[multi-agent-run] Docker not available — skipping integration tests.');
}

/**
 * SPEC-04 — `POST /pulls/:id/review` with `agentIds`: one parent `multi_agent_runs` row whose id
 * is the runs' `batch_id` (AC-12), request validation and workspace checks before any insert
 * (AC-14), one shared diff + intent (AC-15), concurrent agents (AC-16), isolated failures
 * (AC-17), and the grounding decisions in the trace (AC-35).
 */

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@ export const config = {
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

const INTENT = {
  summary: 'Adds a Stripe key to the config.',
  in_scope: ['Config'],
  out_of_scope: [],
  confidence: 'medium',
};

const VALID_FINDING = {
  id: 'f-valid',
  severity: 'CRITICAL',
  category: 'security',
  title: 'Hardcoded Stripe secret key',
  file: 'src/config.ts',
  start_line: 11,
  end_line: 11,
  rationale: 'A live Stripe key is committed in source.',
  confidence: 0.95,
  kind: 'finding',
  in_scope: true,
};

const OFF_DIFF_FINDING = {
  ...VALID_FINDING,
  id: 'f-off',
  severity: 'WARNING',
  category: 'bug',
  title: 'Phantom finding on a line not in the diff',
  start_line: 999,
  end_line: 999,
};

const REVIEW: Review = {
  verdict: 'request_changes',
  summary: 'Hardcoded secret.',
  score: 40,
  findings: [VALID_FINDING],
} as Review;

const REVIEW_WITH_OFF_DIFF: Review = { ...REVIEW, findings: [VALID_FINDING, OFF_DIFF_FINDING] } as Review;

/** System-prompt marker that makes `FailingForLLM` throw for that agent. */
const FAIL_MARKER = 'FAIL-THIS-AGENT';

/** Holds every review call on one shared gate and counts the calls in flight. */
class GatedLLM extends MockLLMProvider {
  inFlight = 0;
  maxInFlight = 0;
  private release!: () => void;
  private readonly gate = new Promise<void>((r) => {
    this.release = r;
  });
  open(): void {
    this.release();
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await this.gate;
      return await super.completeStructured(req);
    } finally {
      this.inFlight--;
    }
  }
}

/** Each review call takes `delayMs`; records when the first call started and the last settled. */
class DelayedLLM extends MockLLMProvider {
  firstStart = 0;
  lastEnd = 0;
  constructor(private readonly delayMs: number, opts: ConstructorParameters<typeof MockLLMProvider>[1]) {
    super('openai', opts);
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (this.firstStart === 0) this.firstStart = Date.now();
    await new Promise((r) => setTimeout(r, this.delayMs));
    try {
      return await super.completeStructured(req);
    } finally {
      this.lastEnd = Date.now();
    }
  }
}

/** Throws for the agent whose system prompt carries FAIL_MARKER. */
class FailingForLLM extends MockLLMProvider {
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const system = (req as { messages: { content: string }[] }).messages[0]?.content ?? '';
    if (system.includes(FAIL_MARKER)) {
      this.calls.push({ method: 'completeStructured', req });
      throw new Error('upstream 500 for agent B');
    }
    return super.completeStructured(req);
  }
}

/** Counts `git diff` calls (the diff load of the shared pre-work). */
class CountingGit extends MockGitClient {
  diffCalls = 0;
  override async diff(...args: Parameters<MockGitClient['diff']>): Promise<UnifiedDiff> {
    this.diffCalls++;
    return super.diff(...args);
  }
}

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

async function until(cond: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return cond();
}

d('SPEC-04 multi-agent run request (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function intentLlm() {
    return new MockLLMProvider('openai', { structuredBySchema: { IntentClassification: INTENT } });
  }

  /** A fresh app, PR and N openai agents. Agents run on `reviewLlm`; the intent on its own mock. */
  async function setup(
    reviewLlm: MockLLMProvider,
    opts: { agents?: number; git?: MockGitClient; prompts?: string[]; intent?: MockLLMProvider } = {},
  ) {
    const db = pg.handle.db;
    const intent = opts.intent ?? intentLlm();
    const app = await buildApp({
      config: config(),
      db,
      overrides: {
        embedder: new MockEmbedder(),
        git: opts.git ?? new MockGitClient({ diff: DIFF }),
        github: new MockGitHubClient(),
        // agents run on openai; the intent classifier defaults to openrouter
        llm: { openai: reviewLlm, openrouter: intent },
      },
    });
    const n = ++seq;
    const agentIds: string[] = [];
    for (let i = 0; i < (opts.agents ?? 3); i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/agents',
        payload: {
          name: `MA agent ${n}-${i}`,
          provider: 'openai',
          model: 'gpt-4.1',
          system_prompt: opts.prompts?.[i] ?? `You are reviewer ${i}.`,
        },
      });
      expect(res.statusCode).toBe(201);
      agentIds.push((res.json() as { id: string }).id);
    }
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: `ma-run-${n}`, fullName: `acme/ma-run-${n}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 700 + n,
        title: 'Add Stripe key',
        author: 'dev',
        branch: 'feat/stripe',
        base: 'main',
        headSha: `sha-ma-${n}`,
        status: 'needs_review',
      })
      .returning();
    return { app, db, pr: pr!, agentIds, intent };
  }

  async function counts() {
    const db = pg.handle.db;
    const runs = await db.select({ id: t.agentRuns.id }).from(t.agentRuns);
    const parents = await db.select({ id: t.multiAgentRuns.id }).from(t.multiAgentRuns);
    return { runs: runs.length, parents: parents.length };
  }

  async function traceOf(runId: string): Promise<RunTrace> {
    const db = pg.handle.db;
    let row: { trace: unknown } | undefined;
    // saveRunTrace runs after the run row is completed → poll for the row (server INSIGHTS).
    for (let i = 0; i < 200 && !row; i++) {
      [row] = await db.select().from(t.runTraces).where(eq(t.runTraces.runId, runId));
      if (!row) await new Promise((r) => setTimeout(r, 25));
    }
    return row!.trace as RunTrace;
  }

  // ---- AC-12 ---------------------------------------------------------------

  it('AC-12: 3 agent ids → one parent whose id is the batch id, returned before any agent finishes', async () => {
    const llm = new GatedLLM('openai', { structured: REVIEW });
    const { app, db, pr, agentIds } = await setup(llm);
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/pulls/${pr.id}/review`,
        payload: { agentIds },
      });
      // The request is accepted and answers with the parent id and one run per agent.
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        pr_id: string;
        multi_agent_run_id: string | null;
        runs: { run_id: string; agent_id: string }[];
        reviews: unknown[];
      };
      expect(body.multi_agent_run_id).toEqual(expect.any(String));
      expect(body.runs.map((r) => r.agent_id)).toEqual(agentIds);

      // The response came while the gated model is still holding every review: all runs running.
      const rows = await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id));
      expect(rows.map((r) => r.status)).toEqual(['running', 'running', 'running']);

      // One parent row for the PR, in the caller's workspace, whose id is every run's batch id.
      const parents = await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, pr.id));
      expect(parents).toHaveLength(1);
      expect(parents[0]).toMatchObject({ id: body.multi_agent_run_id, prId: pr.id, workspaceId });
      expect(rows.map((r) => r.batchId)).toEqual([
        body.multi_agent_run_id,
        body.multi_agent_run_id,
        body.multi_agent_run_id,
      ]);
      // The runs in the response are exactly the batch's rows.
      expect(new Set(body.runs.map((r) => r.run_id))).toEqual(new Set(rows.map((r) => r.id)));
    } finally {
      llm.open();
      await waitForPrRuns(pg.handle.db, pr.id, { expected: 3 });
      await app.close();
    }
  });

  it('AC-12: the {agentId} form also creates a parent', async () => {
    const { app, db, pr, agentIds } = await setup(new MockLLMProvider('openai', { structured: REVIEW }), {
      agents: 1,
    });
    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/review`,
      payload: { agentId: agentIds[0] },
    });
    await waitForPrRuns(db, pr.id, { expected: 1 });
    await app.close();
    const body = res.json() as { multi_agent_run_id: string; runs: { run_id: string }[] };
    // A single-agent call is a one-agent multi-agent run (S-2).
    const [parent] = await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, pr.id));
    expect(parent?.id).toBe(body.multi_agent_run_id);
    const [run] = await db.select().from(t.agentRuns).where(eq(t.agentRuns.id, body.runs[0]!.run_id));
    expect(run?.batchId).toBe(body.multi_agent_run_id);
  });

  it('AC-12: the {all:true} form creates a parent; with no enabled agent it creates none (RV-2)', async () => {
    const { app, db, pr, agentIds } = await setup(new MockLLMProvider('openai', { structured: REVIEW }), {
      agents: 2,
    });
    // Only this test's two agents are enabled, so `all` runs exactly them.
    await db.update(t.agents).set({ enabled: false }).where(eq(t.agents.workspaceId, workspaceId));
    await db.update(t.agents).set({ enabled: true }).where(inArray(t.agents.id, agentIds));

    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } });
    await waitForPrRuns(db, pr.id, { expected: 2 });
    const body = res.json() as { multi_agent_run_id: string; runs: unknown[] };
    // Both enabled agents ran under one parent.
    expect(body.runs).toHaveLength(2);
    const parents = await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, pr.id));
    expect(parents.map((p) => p.id)).toEqual([body.multi_agent_run_id]);

    // With every agent disabled, `all` resolves to nothing: no parent, a null id, no runs.
    await db.update(t.agents).set({ enabled: false }).where(eq(t.agents.workspaceId, workspaceId));
    const before = await counts();
    const empty = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } });
    await app.close();
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ multi_agent_run_id: null, runs: [] });
    expect(await counts()).toEqual(before);
  });

  // ---- AC-14 ---------------------------------------------------------------

  it('AC-14: empty, malformed or too many agent ids → 422 and nothing created', async () => {
    const { app, pr } = await setup(new MockLLMProvider('openai', { structured: REVIEW }), { agents: 0 });
    const before = await counts();
    const tooMany = Array.from({ length: 51 }, () => randomUUID());
    for (const agentIds of [[], ['x'], tooMany]) {
      const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
      // The request body is rejected by validation with the standard error envelope.
      expect(res.statusCode).toBe(422);
      expect((res.json() as { error: { code: string } }).error.code).toBe('validation_error');
    }
    await app.close();
    // No agent run and no parent row was written.
    expect(await counts()).toEqual(before);
  });

  it("AC-14: an unknown id or another workspace's agent → 404 and nothing created", async () => {
    const { app, db, pr, agentIds } = await setup(new MockLLMProvider('openai', { structured: REVIEW }), {
      agents: 1,
    });
    const [otherWs] = await db.insert(t.workspaces).values({ name: `other-${seq}` }).returning();
    const [foreign] = await db
      .insert(t.agents)
      .values({
        workspaceId: otherWs!.id,
        name: 'Foreign agent',
        provider: 'openai',
        model: 'gpt-4.1',
        systemPrompt: 'x',
      })
      .returning();
    const before = await counts();
    for (const ids of [[agentIds[0]!, randomUUID()], [agentIds[0]!, foreign!.id]]) {
      const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds: ids } });
      // Any id that is not an agent of the caller's workspace fails the whole request.
      expect(res.statusCode).toBe(404);
      expect((res.json() as { error: { code: string } }).error.code).toEqual(expect.any(String));
    }
    await app.close();
    // The valid id in the same request did not start a run either.
    expect(await counts()).toEqual(before);
  });

  // ---- AC-15 ---------------------------------------------------------------

  it('AC-15: 3 agents → the diff is loaded once and the intent resolved once', async () => {
    const git = new CountingGit({ diff: DIFF });
    const { app, db, pr, agentIds, intent } = await setup(new MockLLMProvider('openai', { structured: REVIEW }), {
      git,
    });
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
    const runs = await waitForPrRuns(db, pr.id, { expected: 3 });
    await app.close();
    // All three agents reviewed.
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'done']);
    // One `git diff` for the whole run.
    expect(git.diffCalls).toBe(1);
    // One intent classification for the whole run.
    expect(
      intent.calls.filter(
        (c) =>
          c.method === 'completeStructured' &&
          (c.req as { schemaName?: string }).schemaName === 'IntentClassification',
      ),
    ).toHaveLength(1);
  });

  // ---- AC-16 ---------------------------------------------------------------

  it('AC-16: all 3 review calls are in flight at once before any returns', async () => {
    const llm = new GatedLLM('openai', { structured: REVIEW });
    const { app, db, pr, agentIds } = await setup(llm);
    try {
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
      // Without releasing the gate, every agent's review call starts: they do not wait for each other.
      expect(await until(() => llm.inFlight === 3)).toBe(true);
      expect(llm.maxInFlight).toBe(3);
    } finally {
      llm.open();
    }
    const runs = await waitForPrRuns(db, pr.id, { expected: 3 });
    await app.close();
    // Released together, all three finish.
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'done']);
  });

  it('AC-16: with a 300 ms model, 3 agents finish in under 600 ms', async () => {
    const llm = new DelayedLLM(300, { structured: REVIEW });
    const { app, db, pr, agentIds } = await setup(llm);
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
    const runs = await waitForPrRuns(db, pr.id, { expected: 3 });
    await app.close();
    // All three ran.
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'done']);
    // The agents' review calls, from the first start to the last answer, take less than two
    // calls' time (one after another they would take 3 × 300 ms = 900 ms). Timed from the first
    // review call, not the request, so the shared pre-work's DB time under load is not counted.
    expect(llm.lastEnd - llm.firstStart).toBeLessThan(600);
  });

  // ---- AC-17 ---------------------------------------------------------------

  it("AC-17: agent B's model throws → A and C done with findings, B failed with its error", async () => {
    const llm = new FailingForLLM('openai', { structured: REVIEW });
    const { app, db, pr, agentIds } = await setup(llm, {
      prompts: ['You are reviewer A.', `You are reviewer B. ${FAIL_MARKER}`, 'You are reviewer C.'],
    });
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
    const runs = await waitForPrRuns(db, pr.id, { expected: 3 });
    await app.close();
    const parentId = (res.json() as { multi_agent_run_id: string }).multi_agent_run_id;
    const byAgent = new Map(runs.map((r) => [r.agentId, r]));
    const [a, b, c] = agentIds.map((id) => byAgent.get(id)!);

    // B fails with the model's error; A and C still finish.
    expect(b).toMatchObject({ status: 'failed', batchId: parentId });
    expect(b!.error).toContain('upstream 500 for agent B');
    expect([a!.status, c!.status]).toEqual(['done', 'done']);

    // A and C each kept their review and its grounded finding; B stored none.
    for (const run of [a!, c!]) {
      const [review] = await db.select().from(t.reviews).where(eq(t.reviews.runId, run.id));
      const findings = await db.select().from(t.findings).where(eq(t.findings.reviewId, review!.id));
      expect(findings.map((f) => f.title)).toEqual(['Hardcoded Stripe secret key']);
    }
    expect(await db.select().from(t.reviews).where(eq(t.reviews.runId, b!.id))).toHaveLength(0);
  });

  // ---- AC-35 ---------------------------------------------------------------

  it('AC-35: the trace has tokens and cost, and logs the finding the grounding gate dropped', async () => {
    const { app, db, pr, agentIds } = await setup(
      new MockLLMProvider('openai', { structured: REVIEW_WITH_OFF_DIFF }),
      { agents: 1 },
    );
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentIds } });
    const [run] = await waitForPrRuns(db, pr.id, { expected: 1 });
    const trace = await traceOf(run!.id);
    await app.close();

    // One single-pass model call at the mock's 100 in / 50 out tokens and $0.001.
    expect(trace.stats).toMatchObject({ tokens_in: 100, tokens_out: 50, grounding: '1/2 passed' });
    expect(trace.stats.cost_usd).toBeCloseTo(0.001);
    // The off-diff finding's drop is logged with its reason.
    const dropped = trace.log.filter((l) => l.msg.startsWith('grounding dropped'));
    expect(dropped.map((l) => l.msg)).toEqual([
      `grounding dropped "Phantom finding on a line not in the diff": lines 999-999 do not intersect any diff hunk in 'src/config.ts'`,
    ]);
  });
});
