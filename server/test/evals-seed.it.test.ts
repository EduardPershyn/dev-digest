import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { EvalCaseList, EvalRunDetail, type UnifiedDiff } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { SEED_EVAL_AGENT, SEED_EVAL_CASES } from '../src/db/seed-evals.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { parseUnifiedDiff } from '../src/platform/diff-parser.js';
import { validateExpectation } from '../src/modules/evals/helpers.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[evals-seed] Docker not available — skipping integration tests.');
}

/** SPEC-03 AC-32 — the curated eval dataset of the seeded Security Reviewer. */

class NoCloneGit extends MockGitClient {
  override async diff(): Promise<UnifiedDiff> {
    throw new Error('repo not cloned');
  }
}

d('SPEC-03 seeded eval cases (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let agentId: string;

  beforeAll(async () => {
    pg = await startPg();
    // Seed twice: the second run must change nothing.
    await seed(pg.handle.db);
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [agent] = await pg.handle.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, SEED_EVAL_AGENT)));
    agentId = agent!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  async function seededCases() {
    const cases = await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, agentId));
    const exps = cases.length
      ? await db()
          .select()
          .from(t.evalExpectations)
          .where(inArray(t.evalExpectations.caseId, cases.map((c) => c.id)))
      : [];
    return { cases, exps };
  }

  it('AC-32: seeding twice leaves ≥ 8 confirmed cases, ≥ 5 with must_find, ≥ 3 clean, no duplicates', async () => {
    const { cases, exps } = await seededCases();
    // At least 8 cases, each name once.
    expect(cases.length).toBeGreaterThanOrEqual(8);
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
    // One case per fixture and exactly the fixture's expectations (the re-seed added none).
    expect(cases).toHaveLength(SEED_EVAL_CASES.length);
    expect(exps).toHaveLength(SEED_EVAL_CASES.reduce((n, c) => n + c.expectations.length, 0));
    // Every expectation is confirmed and comes from the seed, with no source finding.
    expect(exps.every((e) => e.status === 'confirmed' && e.source === 'seed' && e.sourceFindingId === null)).toBe(true);
    // ≥ 5 cases with a must_find, ≥ 3 with only must_not_flag.
    const kindsOf = (caseId: string) => exps.filter((e) => e.caseId === caseId).map((e) => e.kind);
    expect(cases.filter((c) => kindsOf(c.id).includes('must_find')).length).toBeGreaterThanOrEqual(5);
    expect(
      cases.filter((c) => {
        const k = kindsOf(c.id);
        return k.length > 0 && k.every((x) => x === 'must_not_flag');
      }).length,
    ).toBeGreaterThanOrEqual(3);
    // Seeded cases have no source PR and an agent owner.
    expect(cases.every((c) => c.sourcePrId === null && c.ownerKind === 'agent' && c.ownerId === agentId)).toBe(true);
  });

  it('AC-32: every fixture expectation fits its diff (validateExpectation)', () => {
    for (const c of SEED_EVAL_CASES) {
      const diff = parseUnifiedDiff(c.diff);
      for (const e of c.expectations) {
        // The curated location lies inside a hunk of a file in the case diff.
        expect(validateExpectation(diff, { ...e, finding_kind: 'finding' }), `${c.name} ${e.file}:${e.start_line}`).toBeNull();
      }
    }
  });

  it('AC-32: a re-seed leaves an edited seeded case and the dataset version alone', async () => {
    const { cases, exps } = await seededCases();
    const target = exps[0]!;
    await db().update(t.evalExpectations).set({ title: 'Edited by the owner' }).where(eq(t.evalExpectations.id, target.id));
    const [before] = await db().select().from(t.evalDatasets).where(eq(t.evalDatasets.agentId, agentId));

    await seed(db());

    const after = await seededCases();
    // The user's edit survives and nothing was added.
    expect(after.exps.find((e) => e.id === target.id)!.title).toBe('Edited by the owner');
    expect(after.cases).toHaveLength(cases.length);
    // Nothing new → the dataset version did not move.
    const [ds] = await db().select().from(t.evalDatasets).where(eq(t.evalDatasets.agentId, agentId));
    expect(ds!.version).toBe(before!.version);
  });

  it('AC-32: a run over the seeded dataset with a stub LLM ends done', async () => {
    const llm = new MockLLMProvider('openai', {
      structuredBySchema: { Review: { verdict: 'approve', summary: 'Looks fine.', score: 95, findings: [] } },
    });
    const app = await buildTestApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: db(),
      // The seeded agents use openrouter.
      overrides: { git: new NoCloneGit(), llm: { openrouter: llm } },
    });
    const list = EvalCaseList.parse((await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-cases` })).json());
    // All seeded cases are runnable.
    expect(list.runnable_cases).toBe(SEED_EVAL_CASES.length);

    const res = await app.inject({ method: 'POST', url: `/agents/${agentId}/eval-runs` });
    expect(res.statusCode, res.body).toBe(202);
    let run: EvalRunDetail | undefined;
    for (let i = 0; i < 400; i++) {
      run = EvalRunDetail.parse((await app.inject({ method: 'GET', url: `/eval-runs/${res.json().id}` })).json());
      if (run.status === 'done' || run.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await app.close();

    // Every fixture diff parsed and was reviewed: the run is done with all cases scored.
    expect(run!.status).toBe('done');
    expect(run!.metrics).toMatchObject({ cases_scored: SEED_EVAL_CASES.length, cases_errored: 0 });
    // A model that finds nothing misses every must_find (recall 0) and hits no must_not_flag.
    expect(run!.metrics!.recall).toBe(0);
    expect(run!.metrics!.precision).toBeNull();
    // One model call per case.
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(SEED_EVAL_CASES.length);
  });
});
