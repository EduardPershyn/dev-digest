import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { BlastRadiusResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const SHA = 'c'.repeat(40);

/** M4 — GET /pulls/:id/blast (specs/M4-blast-radius.md). Index rows are seeded directly. */
d('M4 blast route (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: FastifyInstance;
  let workspaceId: string;
  const llms = {
    openai: new MockLLMProvider('openai'),
    anthropic: new MockLLMProvider('anthropic'),
    openrouter: new MockLLMProvider('openrouter'),
  };
  const embedder = new MockEmbedder();

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    app = await buildTestApp({
      config: {
        ...loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
        repoIntelEnabled: true,
      },
      db: pg.handle.db,
      overrides: { embedder, git: new MockGitClient(), llm: llms },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  async function makePull(ws: string, name: string, files: string[]) {
    const db = pg.handle.db;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId: repo!.id,
        number: 1,
        title: 'Blast fixture',
        author: 'dev',
        branch: 'feat/b',
        base: 'main',
        headSha: 'abc123',
        additions: 0,
        deletions: 0,
        filesCount: files.length,
        status: 'needs_review',
      })
      .returning();
    for (const path of files) {
      await db.insert(t.prFiles).values({ prId: pr!.id, path, additions: 1, deletions: 0 });
    }
    return { repoId: repo!.id, prId: pr!.id };
  }

  /** A shared helper with a route and a service as callers, plus a test caller. */
  async function seedIndex(repoId: string, status: 'full' | 'partial' | 'failed') {
    const db = pg.handle.db;
    await db.insert(t.symbols).values(
      [
        ['src/helper.ts', 'helper', 1],
        ['src/service.ts', 'runService', 2],
        ['src/routes.ts', 'routes', 5],
        ['test/helper.test.ts', 'suite', 1],
      ].map(([path, name, line]) => ({
        repoId,
        path: path as string,
        name: name as string,
        kind: 'function',
        line: line as number,
        endLine: 50,
        exported: true,
      })),
    );
    await db.insert(t.references).values(
      [
        ['src/service.ts', 7],
        ['src/routes.ts', 12],
        ['test/helper.test.ts', 3],
      ].map(([fromPath, line]) => ({
        repoId,
        fromPath: fromPath as string,
        toSymbol: 'helper',
        line: line as number,
        declFile: 'src/helper.ts',
      })),
    );
    await db.insert(t.fileRank).values(
      [
        ['src/routes.ts', 0.9],
        ['src/service.ts', 0.5],
        ['test/helper.test.ts', 0.1],
      ].map(([filePath, rank]) => ({
        repoId,
        filePath: filePath as string,
        pagerank: rank as number,
        hotness: 0,
        rank: rank as number,
        percentile: 50,
      })),
    );
    await db.insert(t.fileFacts).values([
      { repoId, filePath: 'src/routes.ts', endpoints: ['GET /orders'], crons: ['0 3 * * *'] },
      { repoId, filePath: 'test/helper.test.ts', endpoints: ['GET /fake'], crons: [] },
    ]);
    await db.insert(t.repoIndexState).values({
      repoId,
      lastIndexedSha: SHA,
      indexerVersion: 2,
      status,
      filesIndexed: 4,
    });
  }

  const get = (id: string) => app.inject({ method: 'GET', url: `/pulls/${id}/blast` });

  async function blastOf(id: string): Promise<BlastRadiusResponse> {
    const res = await get(id);
    expect(res.statusCode).toBe(200);
    const body: unknown = res.json();
    const parsed = BlastRadiusResponse.parse(body);
    // The serializer keeps contract fields only.
    expect(parsed).toEqual(body);
    return parsed;
  }

  it('a changed shared helper: two callers in two files and one endpoint, zero model calls', async () => {
    const { repoId, prId } = await makePull(workspaceId, 'blast-full', ['src/helper.ts']);
    await seedIndex(repoId, 'full');
    expect(await blastOf(prId)).toEqual({
      changed_symbols: [{ name: 'helper', file: 'src/helper.ts', kind: 'function' }],
      downstream: [
        {
          symbol: 'helper',
          callers: [
            { name: 'routes', file: 'src/routes.ts', line: 12 },
            { name: 'runService', file: 'src/service.ts', line: 7 },
            { name: 'suite', file: 'test/helper.test.ts', line: 3 },
          ],
          endpoints_affected: ['GET /orders'],
          crons_affected: ['0 3 * * *'],
        },
      ],
      summary: '1 changed symbol · 3 callers · 1 endpoint · 1 cron',
      degraded: false,
      reason: null,
      indexed_sha: SHA,
      changed_files: 1,
    });
    for (const llm of Object.values(llms)) expect(llm.calls).toHaveLength(0);
  });

  it('a partial index: the same rows, degraded with index_partial', async () => {
    const { repoId, prId } = await makePull(workspaceId, 'blast-partial', ['src/helper.ts']);
    await seedIndex(repoId, 'partial');
    const blast = await blastOf(prId);
    expect(blast).toMatchObject({ degraded: true, reason: 'index_partial', indexed_sha: SHA });
    expect(blast.downstream[0]!.callers).toHaveLength(3);
  });

  it('a failed index: degraded with index_failed, no rows', async () => {
    const { repoId, prId } = await makePull(workspaceId, 'blast-failed', ['src/helper.ts']);
    await seedIndex(repoId, 'failed');
    expect(await blastOf(prId)).toMatchObject({
      downstream: [],
      degraded: true,
      reason: 'index_failed',
      indexed_sha: null,
    });
  });

  it('an unindexed repo without a clone: degraded with no_data', async () => {
    const { prId } = await makePull(workspaceId, 'blast-none', ['src/helper.ts']);
    expect(await blastOf(prId)).toMatchObject({
      changed_symbols: [],
      downstream: [],
      degraded: true,
      reason: 'no_data',
      indexed_sha: null,
      changed_files: 1,
    });
  });

  it('a PR without stored files: an empty map that is not degraded', async () => {
    const { prId } = await makePull(workspaceId, 'blast-nofiles', []);
    expect(await blastOf(prId)).toMatchObject({ degraded: false, reason: null, changed_files: 0 });
  });

  it('unknown PR or another workspace: 404; a non-uuid id is a 4xx', async () => {
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const { prId } = await makePull(other!.id, 'blast-other', ['src/helper.ts']);
    expect((await get(prId)).statusCode).toBe(404);
    expect((await get(randomUUID())).statusCode).toBe(404);
    const bad = (await get('not-a-uuid')).statusCode;
    expect(bad).toBeGreaterThanOrEqual(400);
    expect(bad).toBeLessThan(500);
  });
});
