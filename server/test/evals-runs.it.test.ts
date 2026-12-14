import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  EvalRun,
  EvalRunConfig,
  EvalRunDetail,
  EvalSnapshotCase,
  type StructuredRequest,
  type StructuredResult,
  type UnifiedDiff,
} from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { snapshotHash } from '../src/modules/evals/helpers.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[evals-runs] Docker not available — skipping integration tests.');
}

/**
 * SPEC-03 — eval runs against a real Postgres with a stub LLM: the snapshot on POST (AC-13), the
 * background executor (AC-14, AC-17, AC-20 – AC-21), the guards (AC-18, AC-19, NFR-2), the boot
 * reaper (EC-14) and the run / dashboard routes (AC-31, NFR-5).
 *
 * Building an app reaps every queued/running eval run (EC-14), so each test waits for its runs
 * to finish before the next one builds an app.
 */

const DIFF = [
  'diff --git a/src/config.ts b/src/config.ts',
  '--- a/src/config.ts',
  '+++ b/src/config.ts',
  '@@ -10,3 +10,5 @@',
  '   port: 3000,',
  '+  stripeKey: "sk_live_xxx",',
  '+  region: "eu",',
  '   redisUrl: x,',
  ' };',
].join('\n');
const PATCH = DIFF.split('\n').slice(3).join('\n');

/** Every case gets one finding at the must_find line and one outside the diff (dropped). */
const REVIEW = {
  verdict: 'request_changes',
  summary: 'Secret committed.',
  score: 20,
  findings: [
    {
      id: 'f1',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hard-coded key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live key.',
      confidence: 0.9,
    },
    {
      id: 'f2',
      severity: 'WARNING',
      category: 'bug',
      title: 'Invented',
      file: 'src/invented.ts',
      start_line: 1,
      end_line: 1,
      rationale: 'Not in the diff.',
      confidence: 0.5,
    },
  ],
};

/** Stub provider: optional gate (pending call) and failing call numbers. */
class StubLLM extends MockLLMProvider {
  private gate: Promise<void> | undefined;
  private release: (() => void) | undefined;
  private n = 0;
  pending = 0;

  constructor(private readonly failOn: number[] = []) {
    super('openai', { structuredBySchema: { Review: REVIEW } });
  }
  hold() {
    this.gate = new Promise((r) => (this.release = r));
  }
  open() {
    this.release?.();
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const n = ++this.n;
    if (this.gate) {
      this.pending++;
      await this.gate;
    }
    if (this.failOn.includes(n)) {
      this.calls.push({ method: 'completeStructured', req });
      throw new Error(`stub call ${n} failed`);
    }
    return super.completeStructured(req);
  }
}

class NoCloneGit extends MockGitClient {
  override async diff(): Promise<UnifiedDiff> {
    throw new Error('repo not cloned');
  }
}

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

d('SPEC-03 eval runs (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-ws' }).returning();
    otherWorkspaceId = other!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  function makeApp(llm?: MockLLMProvider) {
    return buildTestApp({
      config: config(),
      db: pg.handle.db,
      overrides: { git: new NoCloneGit(), ...(llm ? { llm: { openai: llm } } : {}) },
    });
  }

  async function newAgent(opts: { ws?: string; provider?: 'openai' | 'anthropic' } = {}) {
    const n = ++seq;
    const [agent] = await db()
      .insert(t.agents)
      .values({
        workspaceId: opts.ws ?? workspaceId,
        name: `run-agent-${n}`,
        provider: opts.provider ?? 'openai',
        model: 'gpt-4.1',
        systemPrompt: `Review carefully #${n}.`,
        strategy: 'single-pass',
      })
      .returning();
    return agent!;
  }

  /** A seeded case with the given expectation statuses (must_find@11 confirmed by default). */
  async function newCase(
    agentId: string,
    exps: Array<{ kind: 'must_find' | 'must_not_flag'; status: 'draft' | 'confirmed'; line?: number }> = [
      { kind: 'must_find', status: 'confirmed' },
    ],
    ws = workspaceId,
  ) {
    const [c] = await db()
      .insert(t.evalCases)
      .values({
        workspaceId: ws,
        ownerKind: 'agent',
        ownerId: agentId,
        agentId,
        name: `case-${++seq}`,
        inputDiff: DIFF,
        inputMeta: { repo_full_name: 'acme/x', pr_number: 1, source: 'seed' },
        prDescription: 'Adds a key.',
      })
      .returning();
    if (exps.length > 0) {
      await db()
        .insert(t.evalExpectations)
        .values(
          exps.map((e) => ({
            caseId: c!.id,
            kind: e.kind,
            status: e.status,
            file: 'src/config.ts',
            startLine: e.line ?? 11,
            endLine: e.line ?? 11,
            title: `${e.kind}@${e.line ?? 11}`,
            source: 'seed' as const,
          })),
        );
    }
    await db()
      .insert(t.evalDatasets)
      .values({ agentId, workspaceId: ws, version: 1 })
      .onConflictDoUpdate({ target: t.evalDatasets.agentId, set: { version: 7 } });
    return c!;
  }

  async function waitForRun(app: FastifyInstance, runId: string): Promise<EvalRunDetail> {
    const start = Date.now();
    for (;;) {
      const res = await app.inject({ method: 'GET', url: `/eval-runs/${runId}` });
      const run = EvalRunDetail.parse(res.json());
      if (run.status === 'done' || run.status === 'failed') return run;
      if (Date.now() - start > 10_000) throw new Error(`eval run ${runId} still ${run.status}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  async function runRow(runId: string) {
    const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, runId));
    return row!;
  }

  const start = (app: FastifyInstance, agentId: string) =>
    app.inject({ method: 'POST', url: `/agents/${agentId}/eval-runs` });

  // ---------------------------------------------------------------- AC-13 / AC-14 / AC-18

  it('AC-13: POST stores a queued run with the snapshot, config and hash, and replies 202 before the model answers; AC-18: a second POST meanwhile is 409', async () => {
    const llm = new StubLLM();
    llm.hold();
    const app = await makeApp(llm);
    const agent = await newAgent();
    // A workspace skill linked to the agent (bumps the agent version).
    const skill = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: `evals-skill-${++seq}`, description: 'Flag secrets.', type: 'security', body: 'No keys.', enabled: true },
    });
    expect(skill.statusCode, skill.body).toBe(201);
    const link = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}/skills`,
      payload: { links: [{ skill_id: skill.json().id, enabled: true }] },
    });
    expect(link.statusCode, link.body).toBe(200);
    const [agentNow] = await db().select().from(t.agents).where(eq(t.agents.id, agent.id));

    const mixed = await newCase(agent.id, [
      { kind: 'must_find', status: 'confirmed' },
      { kind: 'must_not_flag', status: 'draft', line: 13 },
    ]);
    await newCase(agent.id, [{ kind: 'must_not_flag', status: 'draft', line: 12 }]);

    const res = await start(app, agent.id);
    // 202 with a queued run while the stub model call has not resolved.
    expect(res.statusCode, res.body).toBe(202);
    const run = EvalRun.parse(res.json());
    expect(run.status).toBe('queued');
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(0);

    const row = await runRow(run.id);
    const snapshot = EvalSnapshotCase.array().parse(row.snapshot);
    // Only the case with a confirmed expectation is copied, and only its confirmed expectation.
    expect(snapshot.map((c) => c.case_id)).toEqual([mixed.id]);
    expect(snapshot[0]!.expectations.map((e) => e.kind)).toEqual(['must_find']);
    expect(snapshot[0]).toMatchObject({ diff: DIFF, pr_description: 'Adds a key.' });
    // The run keeps the dataset version, a hash of the copy and the case count.
    expect(row.datasetVersion).toBe(7);
    expect(row.snapshotHash).toBe(snapshotHash(row.snapshot));
    expect(row.caseCount).toBe(1);
    // The full agent configuration, skills resolved with their versions.
    const cfg = EvalRunConfig.parse(row.config);
    expect(cfg).toMatchObject({
      provider: 'openai',
      model: 'gpt-4.1',
      system_prompt: agent.systemPrompt,
      strategy: 'single-pass',
      agent_version: agentNow!.version,
    });
    expect(cfg.skills).toEqual([
      expect.objectContaining({ id: skill.json().id, version: 1, body: 'No keys.', type: 'security' }),
    ]);
    expect(row).toMatchObject({ provider: 'openai', model: 'gpt-4.1', agentVersion: agentNow!.version });

    // AC-18: a second POST while this run is active is refused and starts nothing.
    const again = await start(app, agent.id);
    expect(again.statusCode, again.body).toBe(409);
    const runs = await db().select().from(t.evalRuns).where(eq(t.evalRuns.agentId, agent.id));
    expect(runs).toHaveLength(1);

    llm.open();
    const done = await waitForRun(app, run.id);
    await app.close();
    // Once the model answers, the run completes.
    expect(done.status).toBe('done');
  });

  it('AC-14: each case is reviewed once and stores kept, dropped, metrics, cost and duration', async () => {
    const llm = new StubLLM();
    const app = await makeApp(llm);
    const agent = await newAgent();
    await newCase(agent.id, [
      { kind: 'must_find', status: 'confirmed' },
      { kind: 'must_not_flag', status: 'confirmed', line: 13 },
    ]);
    await newCase(agent.id, [{ kind: 'must_not_flag', status: 'confirmed', line: 11 }]);

    const res = await start(app, agent.id);
    expect(res.statusCode, res.body).toBe(202);
    const run = await waitForRun(app, res.json().id);
    await app.close();

    // One structured model call per case (single-pass).
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(2);
    // Per case: the grounded finding kept, the invented one dropped with its reason.
    expect(run.results).toHaveLength(2);
    for (const r of run.results) {
      expect(r.status).toBe('scored');
      expect(r.kept.map((f) => f.file)).toEqual(['src/config.ts']);
      expect(r.dropped).toEqual([expect.objectContaining({ reason: expect.stringContaining('src/invented.ts') })]);
      expect(r.cost_usd).toBe(0.001);
      expect(r.duration_ms).toBeGreaterThanOrEqual(0);
    }
    // Case 1: must_find matched, must_not_flag@13 not hit → passed. Case 2: must_not_flag@11 hit.
    expect(run.results[0]).toMatchObject({
      passed: true,
      metrics: { must_find_total: 1, must_find_matched: 1, must_not_flag_total: 1, must_not_flag_hit: 0, kept: 1, dropped: 1 },
    });
    expect(run.results[1]).toMatchObject({ passed: false, metrics: { must_not_flag_hit: 1 } });
    // Run metrics: recall 1/1, precision 1/(1+1), grounding 2/(2+2), invalid 2, passed 1 of 2.
    expect(run.metrics).toEqual({
      recall: 1,
      precision: 0.5,
      grounding_pass_rate: 0.5,
      invalid_citations: 2,
      cases_passed: 1,
      cases_scored: 2,
      cases_errored: 0,
      cases_total: 2,
    });
    // The run's cost is the sum of its cases; the model and versions are shown.
    expect(run.cost_usd).toBeCloseTo(0.002, 10);
    expect(run).toMatchObject({ model: 'gpt-4.1', agent_version: 1, dataset_version: 7, agent_name: agent.name });
    expect(run.finished_at).not.toBeNull();
  });

  it('AC-17: an eval run writes no reviews, findings or agent_runs and leaves PR state alone', async () => {
    const llm = new StubLLM();
    const app = await makeApp(llm);
    const agent = await newAgent();
    // A case made from a real finding of a real PR.
    const [repo] = await db()
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: `runs-${++seq}`, fullName: `acme/runs-${seq}` })
      .returning();
    const [pr] = await db()
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 4000 + seq,
        title: 't',
        author: 'a',
        branch: 'b',
        base: 'main',
        headSha: 'head-sha-1',
        status: 'needs_review',
        lastReviewedSha: null,
      })
      .returning();
    await db().insert(t.prFiles).values({ prId: pr!.id, path: 'src/config.ts', additions: 2, deletions: 0, patch: PATCH });
    const [review] = await db().insert(t.reviews).values({ workspaceId, prId: pr!.id, agentId: agent.id, kind: 'review' }).returning();
    const [finding] = await db()
      .insert(t.findings)
      .values({
        reviewId: review!.id,
        file: 'src/config.ts',
        startLine: 11,
        endLine: 11,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Key',
        rationale: 'r',
        confidence: 0.9,
        acceptedAt: new Date('2026-12-01T00:00:00Z'),
      })
      .returning();
    const saved = await app.inject({
      method: 'POST',
      url: `/findings/${finding!.id}/eval-case`,
      payload: { kind: 'must_find', file: 'src/config.ts', start_line: 11, end_line: 11, title: 'Key' },
    });
    expect(saved.statusCode, saved.body).toBe(201);

    const counts = async () => ({
      reviews: (await db().select({ n: count() }).from(t.reviews))[0]!.n,
      findings: (await db().select({ n: count() }).from(t.findings))[0]!.n,
      agentRuns: (await db().select({ n: count() }).from(t.agentRuns))[0]!.n,
    });
    const before = await counts();
    const res = await start(app, agent.id);
    const run = await waitForRun(app, res.json().id);
    await app.close();

    // The run itself succeeded.
    expect(run.status).toBe('done');
    // No review, finding or agent run was created.
    expect(await counts()).toEqual(before);
    // The PR's reviewed state is unchanged.
    const [prAfter] = await db().select().from(t.pullRequests).where(eq(t.pullRequests.id, pr!.id));
    expect(prAfter).toMatchObject({ lastReviewedSha: null, status: 'needs_review' });
  });

  // ---------------------------------------------------------------- AC-19 / NFR-2

  it('AC-19: an agent with no case, or only draft expectations, gets 422', async () => {
    const app = await makeApp(new StubLLM());
    const empty = await newAgent();
    const draftsOnly = await newAgent();
    await newCase(draftsOnly.id, [{ kind: 'must_not_flag', status: 'draft' }]);

    const r1 = await start(app, empty.id);
    const r2 = await start(app, draftsOnly.id);
    await app.close();
    // Nothing runnable → 422, and no run row.
    expect(r1.statusCode, r1.body).toBe(422);
    expect(r2.statusCode, r2.body).toBe(422);
    expect(r2.json().error.details.reason).toBe('no_runnable_cases');
    const rows = await db().select().from(t.evalRuns).where(inArray(t.evalRuns.agentId, [empty.id, draftsOnly.id]));
    expect(rows).toHaveLength(0);
  });

  it('NFR-2: more than 50 runnable cases → 422 with the count', async () => {
    const app = await makeApp(new StubLLM());
    const agent = await newAgent();
    for (let i = 0; i < 51; i++) await newCase(agent.id);

    const res = await start(app, agent.id);
    await app.close();
    // Refused with the number of cases in the message and details.
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json().error.message).toContain('51');
    expect(res.json().error.details).toMatchObject({ count: 51, max: 50 });
  });

  // ---------------------------------------------------------------- AC-20 / AC-20a / AC-21

  it('AC-20: a model call that throws on case 2 of 3 errors that case; AC-20a: the run ends done with errored 1', async () => {
    const llm = new StubLLM([2]);
    const app = await makeApp(llm);
    const agent = await newAgent();
    for (let i = 0; i < 3; i++) await newCase(agent.id);

    const run = await waitForRun(app, (await start(app, agent.id)).json().id);
    await app.close();
    // Case 2 is `error` with the reason, the others are scored.
    expect(run.results.map((r) => r.status)).toEqual(['scored', 'error', 'scored']);
    expect(run.results[1]!.error).toBe('stub call 2 failed');
    // The run is done, metrics over the 2 scored cases, errored count 1.
    expect(run.status).toBe('done');
    expect(run.error).toBeNull();
    expect(run.metrics).toMatchObject({ cases_scored: 2, cases_errored: 1, cases_total: 3, recall: 1 });
  });

  it('AC-20a: every case errored → failed with the first case error', async () => {
    const app = await makeApp(new StubLLM([1, 2, 3]));
    const agent = await newAgent();
    for (let i = 0; i < 3; i++) await newCase(agent.id);

    const run = await waitForRun(app, (await start(app, agent.id)).json().id);
    await app.close();
    // No case scored → failed with case 1's reason.
    expect(run.status).toBe('failed');
    expect(run.error).toBe('stub call 1 failed');
    expect(run.metrics).toMatchObject({ cases_scored: 0, cases_errored: 3 });
  });

  it('AC-21: no API key for the provider → failed with the reason and no case results', async () => {
    // No anthropic override and empty hermetic secrets → the provider cannot be resolved.
    const app = await makeApp(new StubLLM());
    const agent = await newAgent({ provider: 'anthropic' });
    await newCase(agent.id);

    const run = await waitForRun(app, (await start(app, agent.id)).json().id);
    await app.close();
    // Failed with the configuration error and nothing reviewed.
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/not configured|anthropic/i);
    expect(run.results).toEqual([]);
    expect(run.metrics).toBeNull();
  });

  // ---------------------------------------------------------------- EC-14

  it('EC-14: on boot, queued and running eval runs end failed "interrupted"', async () => {
    const agentA = await newAgent();
    const agentB = await newAgent();
    const base = {
      workspaceId,
      provider: 'openai',
      model: 'gpt-4.1',
      agentVersion: 1,
      config: {},
      datasetVersion: 1,
      snapshot: [],
      snapshotHash: 'h',
      caseCount: 0,
    };
    const rows = await db()
      .insert(t.evalRuns)
      .values([
        { ...base, agentId: agentA.id, status: 'queued' as const },
        { ...base, agentId: agentB.id, status: 'running' as const },
      ])
      .returning();

    const app = await makeApp();
    await app.close();
    // Both orphaned runs were reaped on boot.
    for (const r of rows) {
      const after = await runRow(r.id);
      expect(after).toMatchObject({ status: 'failed', error: 'interrupted' });
      expect(after.finishedAt).not.toBeNull();
    }
  });

  // ---------------------------------------------------------------- AC-31 / history / NFR-5

  it('AC-31: GET /eval-runs lists the 20 most recent runs of the workspace, newest first, with agent names', async () => {
    const agents = [await newAgent(), await newAgent()];
    const values = Array.from({ length: 22 }, (_, i) => ({
      workspaceId,
      agentId: agents[i % 2]!.id,
      status: 'done' as const,
      provider: 'openai',
      model: 'gpt-4.1',
      agentVersion: 1,
      config: {},
      datasetVersion: 1,
      snapshot: [],
      snapshotHash: `h${i}`,
      caseCount: 0,
      createdAt: new Date(Date.UTC(2099, 0, 1, 0, i)),
    }));
    await db().insert(t.evalRuns).values(values);
    const foreign = await newAgent({ ws: otherWorkspaceId });
    await db()
      .insert(t.evalRuns)
      .values({ ...values[0]!, workspaceId: otherWorkspaceId, agentId: foreign.id, createdAt: new Date(Date.UTC(2100, 0, 1)) });

    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/eval-runs' });
    const limited = await app.inject({ method: 'GET', url: '/eval-runs?limit=5' });
    const tooMany = await app.inject({ method: 'GET', url: '/eval-runs?limit=21' });
    const history = await app.inject({ method: 'GET', url: `/agents/${agents[0]!.id}/eval-runs` });
    await app.close();

    // 20 rows of this workspace, newest first (minute 21 down to 2), with agent names.
    expect(res.statusCode, res.body).toBe(200);
    const runs = EvalRun.array().parse(res.json());
    expect(runs).toHaveLength(20);
    expect(runs.map((r) => r.snapshot_hash)).toEqual(Array.from({ length: 20 }, (_, i) => `h${21 - i}`));
    expect(runs[0]!.agent_name).toBe(agents[1]!.name);
    // The other workspace's newer run is not listed.
    expect(runs.some((r) => r.agent_id === foreign.id)).toBe(false);
    // ?limit narrows the list and is capped at 20.
    expect(EvalRun.array().parse(limited.json())).toHaveLength(5);
    expect(tooMany.statusCode).toBe(422);
    // An agent's history: only its runs, newest first.
    const own = EvalRun.array().parse(history.json());
    expect(own).toHaveLength(11);
    expect(own.every((r) => r.agent_id === agents[0]!.id)).toBe(true);
    expect(own[0]!.snapshot_hash).toBe('h20');
  });

  it("NFR-5: another workspace's agent or run is a 404", async () => {
    const foreign = await newAgent({ ws: otherWorkspaceId });
    await newCase(foreign.id, undefined, otherWorkspaceId);
    const [run] = await db()
      .insert(t.evalRuns)
      .values({
        workspaceId: otherWorkspaceId,
        agentId: foreign.id,
        status: 'done',
        provider: 'openai',
        model: 'gpt-4.1',
        agentVersion: 1,
        config: {},
        datasetVersion: 1,
        snapshot: [],
        snapshotHash: 'h',
        caseCount: 0,
      })
      .returning();

    const app = await makeApp(new StubLLM());
    const codes = [
      (await start(app, foreign.id)).statusCode,
      (await app.inject({ method: 'GET', url: `/agents/${foreign.id}/eval-runs` })).statusCode,
      (await app.inject({ method: 'GET', url: `/eval-runs/${run!.id}` })).statusCode,
    ];
    await app.close();
    // Every route treats the foreign agent / run as missing; no run was started.
    expect(codes).toEqual([404, 404, 404]);
    const rows = await db().select().from(t.evalRuns).where(eq(t.evalRuns.agentId, foreign.id));
    expect(rows).toHaveLength(1);
  });
});
