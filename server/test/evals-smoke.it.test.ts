import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { EvalRunDetail, type UnifiedDiff } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';

/**
 * SPEC-03 AC-36 — the eval smoke test of `pnpm verify:l06`: a fresh Postgres gets every migration
 * applied, then each eval route answers 2xx (stub LLM, no network). Without Docker the suite is
 * skipped with a visible reason (AC-34).
 */

const hasDocker = await dockerAvailable();
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[evals-smoke] AC-36 skipped: Docker not available');
}

const PATCH = ['@@ -10,2 +10,3 @@', '   port: 3000,', '+  stripeKey: "sk_live_xxx",', ' };'].join('\n');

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
  ],
};

class NoCloneGit extends MockGitClient {
  override async diff(): Promise<UnifiedDiff> {
    throw new Error('repo not cloned');
  }
}

describe.skipIf(!hasDocker)(
  hasDocker ? 'AC-36: eval routes on a freshly migrated database' : 'AC-36: skipped: Docker not available',
  () => {
    let pg: PgFixture;
    let app: FastifyInstance;

    beforeAll(async () => {
      // startPg applies every migration to a brand-new container.
      pg = await startPg();
      await seed(pg.handle.db);
      app = await buildTestApp({
        config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
        db: pg.handle.db,
        overrides: {
          git: new NoCloneGit(),
          llm: { openai: new MockLLMProvider('openai', { structuredBySchema: { Review: REVIEW } }) },
        },
      });
    });
    afterAll(async () => {
      await app?.close();
      await pg?.stop();
    });

    it('AC-36: every eval route answers 2xx', async () => {
      const db = pg.handle.db;
      const [ws] = await db.select().from(t.workspaces);
      const [agent] = await db
        .insert(t.agents)
        .values({ workspaceId: ws!.id, name: 'smoke-agent', provider: 'openai', model: 'gpt-4.1', systemPrompt: 'Review.' })
        .returning();
      const [repo] = await db
        .insert(t.repos)
        .values({ workspaceId: ws!.id, owner: 'acme', name: 'smoke', fullName: 'acme/smoke' })
        .returning();
      const [pr] = await db
        .insert(t.pullRequests)
        .values({
          workspaceId: ws!.id,
          repoId: repo!.id,
          number: 1,
          title: 't',
          author: 'a',
          branch: 'b',
          base: 'main',
          headSha: 'abc1234def',
          status: 'needs_review',
        })
        .returning();
      await db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/config.ts', additions: 1, deletions: 0, patch: PATCH });
      const [review] = await db.insert(t.reviews).values({ workspaceId: ws!.id, prId: pr!.id, agentId: agent!.id, kind: 'review' }).returning();
      const [finding] = await db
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
          dismissedAt: new Date('2026-12-01T00:00:00Z'),
        })
        .returning();

      const codes: Record<string, number> = {};
      const call = async (label: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
        const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
        codes[label] = res.statusCode;
        return res;
      };

      await call('GET /findings/:id/eval-case', 'GET', `/findings/${finding!.id}/eval-case`);
      const saved = await call('POST /findings/:id/eval-case', 'POST', `/findings/${finding!.id}/eval-case`, {
        kind: 'must_not_flag',
        file: 'src/config.ts',
        start_line: 11,
        end_line: 11,
        title: 'Key',
      });
      const caseId = saved.json().case.id as string;
      const expId = saved.json().expectation_id as string;
      await call('GET /agents/:id/eval-cases', 'GET', `/agents/${agent!.id}/eval-cases`);
      await call('GET /eval-cases/:id', 'GET', `/eval-cases/${caseId}`);
      await call('PATCH /eval-cases/:id', 'PATCH', `/eval-cases/${caseId}`, { name: 'smoke case' });
      await call('PATCH /eval-expectations/:id', 'PATCH', `/eval-expectations/${expId}`, { title: 'Key (edited)' });
      await call('POST /eval-expectations/:id/confirm', 'POST', `/eval-expectations/${expId}/confirm`);
      const started = await call('POST /agents/:id/eval-runs', 'POST', `/agents/${agent!.id}/eval-runs`);
      const runId = started.json().id as string;
      // Wait for the background run so the DB is idle before teardown.
      for (let i = 0; i < 200; i++) {
        const r = EvalRunDetail.parse((await app.inject({ method: 'GET', url: `/eval-runs/${runId}` })).json());
        if (r.status === 'done' || r.status === 'failed') break;
        await new Promise((res) => setTimeout(res, 25));
      }
      await call('GET /agents/:id/eval-runs', 'GET', `/agents/${agent!.id}/eval-runs`);
      await call('GET /eval-runs/:id', 'GET', `/eval-runs/${runId}`);
      await call('GET /eval-runs', 'GET', '/eval-runs');
      await call('DELETE /eval-expectations/:id', 'DELETE', `/eval-expectations/${expId}`);
      await call('DELETE /eval-cases/:id', 'DELETE', `/eval-cases/${caseId}`);

      // Every eval route answered with a 2xx status.
      const non2xx = Object.entries(codes).filter(([, code]) => code < 200 || code > 299);
      expect(non2xx).toEqual([]);
      // All 13 eval routes were exercised.
      expect(Object.keys(codes)).toHaveLength(13);
    });
  },
);
