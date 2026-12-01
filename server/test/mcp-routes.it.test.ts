/**
 * M4 — the API routes the MCP server needs (specs/M4-mcp-server.md): run by id,
 * PR lookup by number, PR sync. Also proves the API itself enforces workspace
 * access for starting a review (R15); the MCP server adds no permissions.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { PrMeta, RunResult } from '@devdigest/shared';
import type { PrDetail, RepoRef } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/** Counts every GitHub read the pulls module can make. */
class CountingGitHub extends MockGitHubClient {
  calls = 0;
  override async listPullRequests(repo: RepoRef) {
    this.calls += 1;
    return super.listPullRequests(repo);
  }
  override async getPullRequest(repo: RepoRef, n: number) {
    this.calls += 1;
    return super.getPullRequest(repo, n);
  }
}

/** A GitHub client whose PR read fails with the given error. */
class FailingGitHub extends MockGitHubClient {
  constructor(private readonly err: Error) {
    super();
  }
  override async getPullRequest(): Promise<PrDetail> {
    throw this.err;
  }
}

d('M4 MCP routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let otherWorkspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [other] = await pg.handle.db
      .insert(t.workspaces)
      .values({ name: 'other-workspace' })
      .returning();
    otherWorkspaceId = other!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  let seq = 0;
  async function setupRepo(ws = workspaceId) {
    const name = `mcp-${seq++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    return repo!;
  }

  async function setupPull(repo: { id: string; workspaceId: string }, number = 7) {
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: repo.workspaceId,
        repoId: repo.id,
        number,
        title: 'Stored title',
        author: 'marisa.koch',
        branch: 'feat/rl',
        base: 'main',
        headSha: 'stored-sha',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'open',
      })
      .returning();
    return pr!;
  }

  async function setupAgent(ws = workspaceId) {
    const [agent] = await pg.handle.db
      .insert(t.agents)
      .values({
        workspaceId: ws,
        name: 'MCP test agent',
        provider: 'openai',
        model: 'gpt-4.1',
        systemPrompt: 'Review.',
      })
      .returning();
    return agent!;
  }

  async function setupRun(
    pr: { id: string; workspaceId: string },
    agentId: string | null,
    status: string,
  ) {
    const [run] = await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId: pr.workspaceId, agentId, prId: pr.id, status, score: 42 })
      .returning();
    return run!;
  }

  async function setupReview(
    pr: { id: string; workspaceId: string },
    run: { id: string; agentId: string | null },
    values: { kind: 'summary' | 'review'; summary: string },
  ) {
    const [review] = await pg.handle.db
      .insert(t.reviews)
      .values({
        workspaceId: pr.workspaceId,
        prId: pr.id,
        agentId: run.agentId,
        runId: run.id,
        verdict: 'request_changes',
        score: 42,
        model: 'gpt-4.1',
        ...values,
      })
      .returning();
    return review!;
  }

  const app = (github?: MockGitHubClient) =>
    buildTestApp({
      config: config(),
      db: pg.handle.db,
      ...(github ? { overrides: { github } } : {}),
    });

  // ---- GET /runs/:id -------------------------------------------------------

  describe('GET /runs/:id', () => {
    it('returns a done run with its stored review and findings', async () => {
      const api = await app();
      const pr = await setupPull(await setupRepo());
      const agent = await setupAgent();
      const run = await setupRun(pr, agent.id, 'done');
      await setupReview(pr, run, { kind: 'summary', summary: 'not this one' });
      const review = await setupReview(pr, run, { kind: 'review', summary: 'Secret found.' });
      // A later run of the same agent must not leak into this one.
      const later = await setupRun(pr, agent.id, 'done');
      await setupReview(pr, later, { kind: 'review', summary: 'Other run.' });
      await pg.handle.db.insert(t.findings).values({
        reviewId: review.id,
        file: 'src/config.ts',
        startLine: 11,
        endLine: 12,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hardcoded key',
        rationale: 'A live key is committed.',
        confidence: 0.9,
        dismissedAt: new Date(),
      });

      const res = await api.inject({ method: 'GET', url: `/runs/${run.id}` });
      expect(res.statusCode).toBe(200);
      const body = RunResult.parse(res.json());
      expect(body).toMatchObject({
        run_id: run.id,
        pr_id: pr.id,
        agent_id: agent.id,
        agent_name: 'MCP test agent',
        status: 'done',
        score: 42,
      });
      expect(body.review).toMatchObject({
        id: review.id,
        run_id: run.id,
        kind: 'review',
        agent_name: 'MCP test agent',
        summary: 'Secret found.',
      });
      expect(body.review!.findings).toHaveLength(1);
      expect(body.review!.findings[0]).toMatchObject({
        title: 'Hardcoded key',
        start_line: 11,
        end_line: 12,
      });
      expect(body.review!.findings[0]!.dismissed_at).not.toBeNull();
      await api.close();
    });

    it('returns a running run with no review', async () => {
      const api = await app();
      const pr = await setupPull(await setupRepo());
      // App boot reaps running runs, so this one is inserted after it.
      const run = await setupRun(pr, (await setupAgent()).id, 'running');
      const res = await api.inject({ method: 'GET', url: `/runs/${run.id}` });
      expect(res.statusCode).toBe(200);
      expect(RunResult.parse(res.json())).toMatchObject({ status: 'running', review: null });
      await api.close();
    });

    it('404s an unknown run and a run of another workspace', async () => {
      const api = await app();
      const pr = await setupPull(await setupRepo(otherWorkspaceId));
      const run = await setupRun(pr, (await setupAgent(otherWorkspaceId)).id, 'done');
      await setupReview(pr, run, { kind: 'review', summary: 'private' });
      for (const id of [run.id, randomUUID()]) {
        const res = await api.inject({ method: 'GET', url: `/runs/${id}` });
        expect(res.statusCode).toBe(404);
        expect(res.json().error.code).toBe('not_found');
        expect(res.body).not.toContain('private');
      }
      await api.close();
    });

    it("never attaches another workspace's review to a run", async () => {
      const api = await app();
      const pr = await setupPull(await setupRepo());
      const run = await setupRun(pr, null, 'done');
      const foreignPr = await setupPull(await setupRepo(otherWorkspaceId));
      await setupReview(foreignPr, run, { kind: 'review', summary: 'private' });
      const res = await api.inject({ method: 'GET', url: `/runs/${run.id}` });
      expect(RunResult.parse(res.json()).review).toBeNull();
      await api.close();
    });
  });

  // ---- POST /pulls/:id/review: the API enforces access itself ----------------

  describe('POST /pulls/:id/review workspace scope', () => {
    const countRuns = async () => (await pg.handle.db.select().from(t.agentRuns)).length;

    it("404s another workspace's PR and creates no run", async () => {
      const api = await app();
      const pr = await setupPull(await setupRepo(otherWorkspaceId));
      const agent = await setupAgent();
      const before = await countRuns();
      const res = await api.inject({
        method: 'POST',
        url: `/pulls/${pr.id}/review`,
        payload: { agentId: agent.id },
      });
      expect(res.statusCode).toBe(404);
      expect(await countRuns()).toBe(before);
      await api.close();
    });

    it("404s another workspace's agent and creates no run", async () => {
      const api = await app();
      const pr = await setupPull(await setupRepo());
      const agent = await setupAgent(otherWorkspaceId);
      const before = await countRuns();
      const res = await api.inject({
        method: 'POST',
        url: `/pulls/${pr.id}/review`,
        payload: { agentId: agent.id },
      });
      expect(res.statusCode).toBe(404);
      expect(await countRuns()).toBe(before);
      await api.close();
    });
  });

  // ---- GET /repos/:id/pulls/:number ------------------------------------------

  describe('GET /repos/:id/pulls/:number', () => {
    it('returns the stored PR without calling GitHub', async () => {
      const gh = new CountingGitHub();
      const api = await app(gh);
      const repo = await setupRepo();
      await setupPull(repo, 6);
      const pr = await setupPull(repo, 7);
      const res = await api.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/7` });
      expect(res.statusCode).toBe(200);
      expect(PrMeta.parse(res.json())).toMatchObject({
        id: pr.id,
        number: 7,
        head_sha: 'stored-sha',
        status: 'needs_review',
      });
      expect(gh.calls).toBe(0);
      await api.close();
    });

    it('404s a PR that is not stored, still without calling GitHub', async () => {
      const gh = new CountingGitHub();
      const api = await app(gh);
      const repo = await setupRepo();
      await setupPull(await setupRepo(), 8); // same number, other repo
      const res = await api.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/8` });
      expect(res.statusCode).toBe(404);
      expect(gh.calls).toBe(0);
      await api.close();
    });

    it("404s another workspace's repo", async () => {
      const api = await app();
      const repo = await setupRepo(otherWorkspaceId);
      await setupPull(repo, 7);
      const res = await api.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/7` });
      expect(res.statusCode).toBe(404);
      await api.close();
    });

    it('rejects a number that is not a positive 32-bit integer', async () => {
      const api = await app();
      const repo = await setupRepo();
      for (const n of ['abc', '0', '-1', '1.5', '99999999999']) {
        const res = await api.inject({ method: 'GET', url: `/repos/${repo.id}/pulls/${n}` });
        expect(res.statusCode, n).toBe(422);
      }
      await api.close();
    });
  });

  // ---- POST /repos/:id/pulls/:number/sync --------------------------------------

  describe('POST /repos/:id/pulls/:number/sync', () => {
    const sync = async (github: MockGitHubClient | undefined, repoId: string, number = 7) => {
      const api = await app(github);
      const res = await api.inject({
        method: 'POST',
        url: `/repos/${repoId}/pulls/${number}/sync`,
      });
      await api.close();
      return res;
    };
    const pullsOf = (repoId: string) =>
      pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.repoId, repoId));

    it('imports a missing PR with its files and body', async () => {
      const repo = await setupRepo();
      const res = await sync(new MockGitHubClient({ detail: { head_sha: 'gh-sha' } }), repo.id);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.synced).toBe(true);
      const [stored] = await pullsOf(repo.id);
      expect(PrMeta.parse(body.pull)).toMatchObject({
        id: stored!.id,
        number: 7,
        head_sha: 'gh-sha',
        additions: 247,
        files_count: 9,
      });
      expect(stored!.body).toContain('Add rate limiting');
      const files = await pg.handle.db
        .select()
        .from(t.prFiles)
        .where(eq(t.prFiles.prId, stored!.id));
      expect(files.map((f) => f.path)).toEqual(['src/config.ts']);
    });

    it('moves head_sha of a stored PR and keeps its id', async () => {
      const repo = await setupRepo();
      const pr = await setupPull(repo);
      const res = await sync(new MockGitHubClient({ detail: { head_sha: 'moved-sha' } }), repo.id);
      expect(res.json()).toMatchObject({
        synced: true,
        pull: { id: pr.id, head_sha: 'moved-sha' },
      });
      const rows = await pullsOf(repo.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.headSha).toBe('moved-sha');
    });

    it('serves the stored PR with synced: false when GitHub is unavailable', async () => {
      const repo = await setupRepo();
      const pr = await setupPull(repo);
      const failing = new FailingGitHub(Object.assign(new Error('boom'), { status: 503 }));
      // No client at all (no token) and a failing client are the same to the caller.
      for (const gh of [undefined, failing]) {
        const res = await sync(gh, repo.id);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({
          synced: false,
          pull: { id: pr.id, head_sha: 'stored-sha' },
        });
      }
      expect((await pullsOf(repo.id))[0]!.headSha).toBe('stored-sha');
    });

    it('502s when GitHub is unavailable and the PR is not stored', async () => {
      const repo = await setupRepo();
      const failing = new FailingGitHub(Object.assign(new Error('boom'), { status: 503 }));
      for (const gh of [undefined, failing]) {
        const res = await sync(gh, repo.id);
        expect(res.statusCode).toBe(502);
        expect(res.json().error.code).toBe('external_service_error');
      }
      expect(await pullsOf(repo.id)).toHaveLength(0);
    });

    it('404s when GitHub has no such PR, stored or not', async () => {
      const missing = new FailingGitHub(Object.assign(new Error('Not Found'), { status: 404 }));
      const empty = await setupRepo();
      const repo = await setupRepo();
      await setupPull(repo);
      for (const id of [empty.id, repo.id]) {
        const res = await sync(missing, id);
        expect(res.statusCode).toBe(404);
        expect(res.json().error.code).toBe('not_found');
      }
      expect(await pullsOf(empty.id)).toHaveLength(0);
    });

    it('is atomic: concurrent refreshes never duplicate files or show an empty PR', async () => {
      const files = ['a.ts', 'b.ts', 'c.ts'].map((path) => ({
        path,
        additions: 1,
        deletions: 0,
        patch: '@@ -1 +1 @@\n+x',
      }));
      const api = await app(new MockGitHubClient({ detail: { files } }));
      const repo = await setupRepo();
      const url = `/repos/${repo.id}/pulls/7/sync`;
      const first = await api.inject({ method: 'POST', url });
      const prId = first.json().pull.id as string;
      const countFiles = async () =>
        (await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId))).length;

      for (let round = 0; round < 10; round += 1) {
        let running = true;
        const seen: number[] = [];
        const reader = (async () => {
          while (running) seen.push(await countFiles());
        })();
        const responses = await Promise.all([
          api.inject({ method: 'POST', url }),
          api.inject({ method: 'POST', url }),
          api.inject({ method: 'GET', url: `/pulls/${prId}` }),
        ]);
        running = false;
        await reader;
        expect(responses.map((r) => r.statusCode)).toEqual([200, 200, 200]);
        expect([...new Set(seen)]).toEqual([3]);
        expect(await countFiles()).toBe(3);
      }
      await api.close();
    });

    it('keeps the stored head and files when saving the new ones fails', async () => {
      const repo = await setupRepo();
      await sync(new MockGitHubClient({ detail: { head_sha: 'good-sha' } }), repo.id);
      const bad = { path: 'x.ts', additions: 'NaN' as unknown as number, deletions: 0 };
      const res = await sync(
        new MockGitHubClient({ detail: { head_sha: 'bad-sha', files: [bad] } }),
        repo.id,
      );
      expect(res.statusCode).toBe(500);
      const [stored] = await pullsOf(repo.id);
      expect(stored!.headSha).toBe('good-sha');
      const files = await pg.handle.db
        .select()
        .from(t.prFiles)
        .where(eq(t.prFiles.prId, stored!.id));
      expect(files.map((f) => f.path)).toEqual(['src/config.ts']);
    });

    it("404s another workspace's repo and stores nothing", async () => {
      const gh = new CountingGitHub();
      const repo = await setupRepo(otherWorkspaceId);
      const res = await sync(gh, repo.id);
      expect(res.statusCode).toBe(404);
      expect(gh.calls).toBe(0);
      expect(await pullsOf(repo.id)).toHaveLength(0);
    });
  });
});
