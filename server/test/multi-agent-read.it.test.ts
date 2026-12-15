import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { MultiAgentRun, RunEstimates } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[multi-agent-read] Docker not available — skipping integration tests.');
}

/**
 * SPEC-04 — the results read `GET /multi-agent/runs/:id` (AC-18, AC-27, EC-4, EC-5, EC-10, NFR-4)
 * and the estimates read `GET /multi-agent/estimates` (AC-7, AC-8). Rows are seeded directly
 * (server INSIGHTS 2026-11-20): no agent runs, no model.
 */

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

type Db = PgFixture['handle']['db'];

d('SPEC-04 multi-agent reads (Testcontainers pg)', () => {
  let pg: PgFixture;
  let db: Db;
  let app: FastifyInstance;
  let workspaceId: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    db = pg.handle.db;
    await seed(db);
    const [ws] = await db.select().from(t.workspaces);
    workspaceId = ws!.id;
    app = await buildApp({
      config: config(),
      db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient(), github: new MockGitHubClient() },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  async function makePr(ws = workspaceId) {
    const n = ++seq;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: `ma-read-${n}`, fullName: `acme/ma-read-${n}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId: repo!.id,
        number: 900 + n,
        title: `Add cache layer ${n}`,
        author: 'dev',
        branch: 'feat/cache',
        base: 'main',
        headSha: `sha-read-${n}`,
        status: 'needs_review',
      })
      .returning();
    return { repo: repo!, pr: pr! };
  }

  async function makeAgent(name: string, opts: { model?: string; ws?: string } = {}) {
    const [agent] = await db
      .insert(t.agents)
      .values({
        workspaceId: opts.ws ?? workspaceId,
        name,
        provider: 'openai',
        model: opts.model ?? 'gpt-4.1',
        systemPrompt: 'x',
      })
      .returning();
    return agent!;
  }

  async function makeRun(values: {
    agentId: string | null;
    prId: string;
    batchId: string | null;
    status: string;
    model?: string;
    durationMs?: number | null;
    costUsd?: number | null;
    error?: string | null;
    ws?: string;
  }) {
    const [run] = await db
      .insert(t.agentRuns)
      .values({
        workspaceId: values.ws ?? workspaceId,
        agentId: values.agentId,
        prId: values.prId,
        batchId: values.batchId,
        provider: 'openai',
        model: values.model ?? 'gpt-4.1',
        status: values.status,
        durationMs: values.durationMs ?? null,
        tokensIn: values.status === 'done' ? 1200 : null,
        tokensOut: values.status === 'done' ? 300 : null,
        costUsd: values.costUsd ?? null,
        score: values.status === 'done' ? 70 : null,
        error: values.error ?? null,
      })
      .returning();
    return run!;
  }

  async function makeReview(
    run: { id: string; agentId: string | null },
    prId: string,
    findings: Array<{ title: string; severity: string; category: string; start: number; end: number; file?: string }>,
    createdAt = new Date('2026-12-15T10:00:00Z'),
  ) {
    const [review] = await db
      .insert(t.reviews)
      .values({
        workspaceId,
        prId,
        agentId: run.agentId,
        runId: run.id,
        kind: 'review',
        verdict: 'request_changes',
        summary: `summary of ${run.id}`,
        score: 70,
        model: 'gpt-4.1',
        createdAt,
      })
      .returning();
    const rows = findings.length
      ? await db
          .insert(t.findings)
          .values(
            findings.map((f) => ({
              reviewId: review!.id,
              file: f.file ?? 'src/cache.ts',
              startLine: f.start,
              endLine: f.end,
              severity: f.severity,
              category: f.category,
              title: f.title,
              rationale: `why: ${f.title}`,
              confidence: 0.8,
            })),
          )
          .returning()
      : [];
    return { review: review!, findings: rows };
  }

  /**
   * A 3-agent run on a fresh PR: Alpha and Beta flag the same line (one group), Alpha also flags
   * a second spot alone, Gamma failed. An older batch of Alpha on the same PR is not part of it.
   */
  async function seedRun() {
    const { repo, pr } = await makePr();
    const alpha = await makeAgent(`Alpha ${seq}`);
    const beta = await makeAgent(`Beta ${seq}`);
    const gamma = await makeAgent(`Gamma ${seq}`);
    const batchId = randomUUID();
    await db.insert(t.multiAgentRuns).values({ id: batchId, workspaceId, prId: pr.id });

    // EC-10 — an older review of the same PR in another batch.
    const oldRun = await makeRun({ agentId: alpha.id, prId: pr.id, batchId: randomUUID(), status: 'done' });
    await makeReview(oldRun, pr.id, [
      { title: 'Old finding', severity: 'WARNING', category: 'bug', start: 1, end: 1 },
    ]);

    const runA = await makeRun({ agentId: alpha.id, prId: pr.id, batchId, status: 'done', durationMs: 8200, costUsd: 0.06 });
    const runB = await makeRun({ agentId: beta.id, prId: pr.id, batchId, status: 'done', durationMs: 7400, costUsd: 0.05 });
    const runC = await makeRun({
      agentId: gamma.id,
      prId: pr.id,
      batchId,
      status: 'failed',
      durationMs: 10,
      error: 'openai is not configured',
    });
    const a = await makeReview(runA, pr.id, [
      { title: 'Cache key is not escaped', severity: 'CRITICAL', category: 'security', start: 10, end: 12 },
      { title: 'Unbounded cache growth', severity: 'WARNING', category: 'perf', start: 40, end: 44 },
    ]);
    const b = await makeReview(runB, pr.id, [
      { title: 'Unescaped cache key allows injection', severity: 'CRITICAL', category: 'security', start: 11, end: 11 },
    ]);
    return { repo, pr, alpha, beta, gamma, batchId, runA, runB, runC, a, b };
  }

  async function read(id: string) {
    return app.inject({ method: 'GET', url: `/multi-agent/runs/${id}` });
  }

  // ---- AC-18 ---------------------------------------------------------------

  it('AC-18: returns the PR, every agent run of the batch with its findings, and the groups', async () => {
    const s = await seedRun();
    const res = await read(s.batchId);
    // The run is read in one response.
    expect(res.statusCode).toBe(200);
    const body = res.json() as MultiAgentRun;

    // PR identity for the header and FindingCard's GitHub link.
    expect(body).toMatchObject({
      id: s.batchId,
      pr_id: s.pr.id,
      pr_number: s.pr.number,
      pr_title: s.pr.title,
      repo_full_name: s.repo.fullName,
      head_sha: s.pr.headSha,
    });
    expect(body.ran_at).toEqual(expect.any(String));

    // Only this batch's three runs, ordered by agent name (EC-10: the older Alpha run is absent).
    expect(body.agents.map((a) => a.run_id)).toEqual([s.runA.id, s.runB.id, s.runC.id]);
    expect(body.agents[0]).toEqual({
      run_id: s.runA.id,
      agent_id: s.alpha.id,
      agent_name: s.alpha.name,
      provider: 'openai',
      model: 'gpt-4.1',
      status: 'done',
      error: null,
      duration_ms: 8200,
      tokens_in: 1200,
      tokens_out: 300,
      cost_usd: 0.06,
      score: 70,
      verdict: 'request_changes',
      summary: `summary of ${s.runA.id}`,
      findings: expect.any(Array),
    });
    // Alpha's findings are its own two, never the older batch's.
    expect(body.agents[0]!.findings.map((f) => f.title).sort()).toEqual([
      'Cache key is not escaped',
      'Unbounded cache growth',
    ]);
    expect(body.agents[0]!.findings.find((f) => f.title === 'Cache key is not escaped')).toMatchObject({
      severity: 'CRITICAL',
      category: 'security',
      file: 'src/cache.ts',
      start_line: 10,
      end_line: 12,
      review_id: s.a.review.id,
      accepted_at: null,
      dismissed_at: null,
    });
    // The failed agent keeps its status and error, with no review.
    expect(body.agents[2]).toMatchObject({
      agent_name: s.gamma.name,
      status: 'failed',
      error: 'openai is not configured',
      score: null,
      verdict: null,
      summary: null,
      findings: [],
    });

    // Groups (hand-worked): Alpha's line 10–12 and Beta's line 11 share file, lines and category
    // → one group (both CRITICAL, Gamma failed → no conflict); Alpha's 40–44 is alone and Beta,
    // a done agent, did not flag it → conflict.
    expect(body.groups.map((g) => ({ title: g.title, start: g.start_line, n: g.members.length, conflict: g.conflict })))
      .toEqual([
        { title: 'Cache key is not escaped', start: 10, n: 2, conflict: false },
        { title: 'Unbounded cache growth', start: 40, n: 1, conflict: true },
      ]);
  });

  it("AC-18: an unknown id or another workspace's run → 404 (NFR-4)", async () => {
    // A well-formed id that names no run.
    expect((await read(randomUUID())).statusCode).toBe(404);

    const [other] = await db.insert(t.workspaces).values({ name: `ma-other-${seq}` }).returning();
    const { pr } = await makePr(other!.id);
    const foreignId = randomUUID();
    await db.insert(t.multiAgentRuns).values({ id: foreignId, workspaceId: other!.id, prId: pr.id });
    // Another workspace's run is not visible to the caller.
    const res = await read(foreignId);
    expect(res.statusCode).toBe(404);
    expect((res.json() as { error: { code: string } }).error.code).toBe('not_found');
  });

  // ---- AC-27 ---------------------------------------------------------------

  it('AC-27: group members carry finding, agent and run ids; reads never change findings', async () => {
    const s = await seedRun();
    const snapshot = () =>
      db
        .select()
        .from(t.findings)
        .where(inArray(t.findings.reviewId, [s.a.review.id, s.b.review.id]))
        .orderBy(asc(t.findings.id));
    const before = await snapshot();

    const first = (await read(s.batchId)).json() as MultiAgentRun;
    await read(s.batchId);

    // The shared group lists each original finding with its agent and agent run.
    const escaped = s.a.findings.find((f) => f.title === 'Cache key is not escaped')!;
    expect(first.groups[0]!.members).toEqual([
      { finding_id: escaped.id, agent_id: s.alpha.id, run_id: s.runA.id, severity: 'CRITICAL', title: escaped.title },
      {
        finding_id: s.b.findings[0]!.id,
        agent_id: s.beta.id,
        run_id: s.runB.id,
        severity: 'CRITICAL',
        title: 'Unescaped cache key allows injection',
      },
    ]);
    // Two reads later, the stored findings are exactly as before.
    expect(await snapshot()).toEqual(before);
  });

  // ---- EC-4 / EC-5 -----------------------------------------------------------

  it('EC-4: a deleted agent → agent_id and agent_name null, its findings still listed', async () => {
    const s = await seedRun();
    await db.delete(t.agents).where(eq(t.agents.id, s.beta.id));
    const body = (await read(s.batchId)).json() as MultiAgentRun;
    const orphan = body.agents.find((a) => a.run_id === s.runB.id)!;
    // The run stays in the result, attributed by run id only ("Unknown agent").
    expect(orphan).toMatchObject({ agent_id: null, agent_name: null, status: 'done' });
    expect(orphan.findings.map((f) => f.title)).toEqual(['Unescaped cache key allows injection']);
    // Its finding still joins the group, attributed by run id.
    expect(body.groups[0]!.members.map((m) => [m.agent_id, m.run_id])).toEqual([
      [s.alpha.id, s.runA.id],
      [null, s.runB.id],
    ]);
  });

  it('EC-5: deleting the PR deletes the run → 404', async () => {
    const s = await seedRun();
    await db.delete(t.pullRequests).where(eq(t.pullRequests.id, s.pr.id));
    // The parent row went with the PR (FK cascade).
    expect(await db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.id, s.batchId))).toHaveLength(0);
    // The results link answers not found.
    expect((await read(s.batchId)).statusCode).toBe(404);
  });

  // ---- AC-7 ----------------------------------------------------------------

  it("AC-7: estimates are the means of the agent's done runs with its current model", async () => {
    const { pr } = await makePr();
    const measured = await makeAgent(`Measured ${seq}`);
    const fresh = await makeAgent(`Fresh ${seq}`);
    const unpriced = await makeAgent(`Unpriced ${seq}`);
    const [other] = await db.insert(t.workspaces).values({ name: `ma-est-${seq}` }).returning();
    const foreign = await makeAgent(`Foreign ${seq}`, { ws: other!.id });

    const run = (v: Parameters<typeof makeRun>[0]) => makeRun({ prId: pr.id, batchId: randomUUID(), ...v });
    // Measured: three done runs of gpt-4.1 (one without a cost) count; another model and a failed
    // run do not.
    await run({ agentId: measured.id, status: 'done', durationMs: 1000, costUsd: 0.02 });
    await run({ agentId: measured.id, status: 'done', durationMs: 2000, costUsd: 0.04 });
    await run({ agentId: measured.id, status: 'done', durationMs: 3000, costUsd: null });
    await run({ agentId: measured.id, status: 'done', model: 'gpt-4o', durationMs: 90_000, costUsd: 9 });
    await run({ agentId: measured.id, status: 'failed', durationMs: 50_000, costUsd: 5 });
    // Unpriced: a duration but never a cost.
    await run({ agentId: unpriced.id, status: 'done', durationMs: 4001, costUsd: null });
    await run({ agentId: unpriced.id, status: 'done', durationMs: 4002, costUsd: null });

    const res = await app.inject({ method: 'GET', url: '/multi-agent/estimates' });
    expect(res.statusCode).toBe(200);
    const byAgent = new Map((res.json() as RunEstimates).map((e) => [e.agent_id, e]));

    // (1000 + 2000 + 3000) / 3 = 2000 ms; cost (0.02 + 0.04) / 2 = 0.03, the null cost skipped.
    expect(byAgent.get(measured.id)!.duration_ms).toBe(2000);
    expect(byAgent.get(measured.id)!.cost_usd).toBeCloseTo(0.03);
    // No run at all → no estimate for either value.
    expect(byAgent.get(fresh.id)).toEqual({ agent_id: fresh.id, duration_ms: null, cost_usd: null });
    // (4001 + 4002) / 2 = 4001.5 → rounded to 4002 ms; no known cost → null (AC-8).
    expect(byAgent.get(unpriced.id)).toEqual({ agent_id: unpriced.id, duration_ms: 4002, cost_usd: null });
    // Only the caller's workspace agents are estimated.
    expect(byAgent.has(foreign.id)).toBe(false);
  });
});
