import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { ContextAttachments, ContextDocList, ContextDocText } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MAX_CONTEXT_DOCS } from '../src/modules/context/constants.js';
import { MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[context] Docker not available — skipping integration tests.');
}

/**
 * M5 — Project Context (specs/M5-project-context.md): discovery over a temp
 * clone, containment, the cap, preview allowlist, per-repository attachments
 * for agents and skills (paths only), and the FK cascades.
 */

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const MATCHING = [
  '.devdigest/specs/rules.md',
  'docs/architecture.md',
  'docs/deep/nested/guide.md',
  'docs/specs/payments.md',
  'insights/2026/lessons.md',
  'server/docs/api.md',
  'specs/M5.md',
  'specs/empty.md',
];

function write(root: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
}

d('M5 project context (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let sandbox: string;
  let cloneRoot: string;
  let bigClone: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;

    // sandbox/clones/.env (outside the clone) + sandbox/clones/main (the clone):
    // docs/leak.md -> ../../.env resolves to it
    sandbox = mkdtempSync(path.join(tmpdir(), 'dd-context-'));
    mkdirSync(path.join(sandbox, 'clones'), { recursive: true });
    writeFileSync(path.join(sandbox, 'clones', '.env'), 'OPENROUTER_API_KEY=sk-leaked\n');
    cloneRoot = path.join(sandbox, 'clones', 'main');
    mkdirSync(cloneRoot, { recursive: true });
    for (const rel of MATCHING) {
      write(root(), rel, rel === 'specs/empty.md' ? '' : `# ${rel}\n\nThe rules of ${rel}.\n`);
    }
    // non-matching
    write(root(), 'README.md', '# readme');
    write(root(), 'src/a.md', '# not a doc folder');
    write(root(), 'docs/x.txt', 'not markdown');
    // AC-3 exclusions
    write(root(), 'node_modules/docs/a.md', '# vendored');
    write(root(), 'pkg/node_modules/x/docs/b.md', '# vendored deep');
    write(root(), '.git/docs/c.md', '# git internals');
    symlinkSync('../../.env', path.join(root(), 'docs', 'leak.md'));
    write(root(), 'docs/huge.md', 'x'.repeat(2 * 1024 * 1024 + 1));

    bigClone = path.join(sandbox, 'clones', 'big');
    for (let i = 0; i <= MAX_CONTEXT_DOCS; i++) {
      write(bigClone, `docs/doc-${String(i).padStart(4, '0')}.md`, `doc ${i}`);
    }

    app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        github: new MockGitHubClient(),
      },
    });
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
    if (sandbox) rmSync(sandbox, { recursive: true, force: true });
  });

  function root() {
    return cloneRoot;
  }

  async function newRepo(clonePath: string | null = cloneRoot) {
    const n = ++seq;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: `ctx-${n}`, fullName: `acme/ctx-${n}`, clonePath })
      .returning();
    return repo!;
  }

  async function newAgent() {
    const n = ++seq;
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name: `Context agent ${n}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'x' },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; name: string };
  }

  async function newSkill() {
    const n = ++seq;
    const [skill] = await pg.handle.db
      .insert(t.skills)
      .values({
        workspaceId,
        name: `ctx-skill-${n}`,
        description: 'd',
        type: 'custom',
        source: 'manual',
        body: 'b',
      })
      .returning();
    return skill!;
  }

  const list = async (repoId: string) => {
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/context` });
    expect(res.statusCode).toBe(200);
    return ContextDocList.parse(res.json());
  };

  const put = (kind: 'agents' | 'skills', id: string, repoId: string, paths: string[]) =>
    app.inject({ method: 'PUT', url: `/${kind}/${id}/context`, payload: { repo_id: repoId, paths } });

  const get = async (kind: 'agents' | 'skills', id: string, repoId: string) => {
    const res = await app.inject({ method: 'GET', url: `/${kind}/${id}/context?repo_id=${repoId}` });
    expect(res.statusCode).toBe(200);
    return ContextAttachments.parse(res.json());
  };

  it('AC-1: lists exactly the matching .md files at every depth with path, type and tokens', async () => {
    const repo = await newRepo();
    const body = await list(repo.id);
    expect(body.cloned).toBe(true);
    expect(body.truncated).toBe(false);
    expect(body.roots).toEqual(['**/{specs,docs,insights}/**/*.md']);
    expect(body.docs.map((x) => x.path)).toEqual(MATCHING);

    const byPath = new Map(body.docs.map((x) => [x.path, x]));
    expect(byPath.get('docs/deep/nested/guide.md')).toMatchObject({
      name: 'guide.md',
      folder: 'docs/deep/nested',
      type: 'docs',
    });
    expect(byPath.get('.devdigest/specs/rules.md')!.type).toBe('specs');
    expect(byPath.get('docs/specs/payments.md')!.type).toBe('specs'); // EC-11
    expect(byPath.get('insights/2026/lessons.md')!.type).toBe('insights');
    expect(byPath.get('specs/M5.md')!.tokens).toBeGreaterThan(0);
    expect(byPath.get('specs/M5.md')!.size).toBe(Buffer.byteLength('# specs/M5.md\n\nThe rules of specs/M5.md.\n'));
    expect(byPath.get('specs/empty.md')).toMatchObject({ tokens: 0, size: 0 }); // EC-12
    expect(byPath.get('specs/M5.md')!.used_by).toEqual({ agents: [], skills: [] });
  });

  it('AC-3: leaves out node_modules/.git, a symlink out of the clone and a file over the cap', async () => {
    const repo = await newRepo();
    const paths = (await list(repo.id)).docs.map((x) => x.path);
    expect(paths).not.toContain('node_modules/docs/a.md');
    expect(paths).not.toContain('pkg/node_modules/x/docs/b.md');
    expect(paths).not.toContain('.git/docs/c.md');
    expect(paths).not.toContain('docs/leak.md');
    expect(paths).not.toContain('docs/huge.md');
    expect(JSON.stringify(await list(repo.id))).not.toContain('sk-leaked');
  });

  it(`AC-3: returns at most MAX_CONTEXT_DOCS documents and flags the rest`, async () => {
    const repo = await newRepo(bigClone);
    const body = await list(repo.id);
    expect(body.truncated).toBe(true);
    expect(body.docs).toHaveLength(MAX_CONTEXT_DOCS);
    expect(body.docs[0]!.path).toBe('docs/doc-0000.md');
  });

  it('EC-2: a repository without a clone reports cloned: false', async () => {
    const repo = await newRepo(null);
    expect(await list(repo.id)).toEqual({
      cloned: false,
      roots: ['**/{specs,docs,insights}/**/*.md'],
      truncated: false,
      docs: [],
    });
    const agent = await newAgent();
    const res = await put('agents', agent.id, repo.id, ['docs/architecture.md']);
    expect(res.statusCode).toBe(409);
  });

  it('previews a listed document with its current text', async () => {
    const repo = await newRepo();
    const res = await app.inject({
      method: 'GET',
      url: `/repos/${repo.id}/context/doc?path=${encodeURIComponent('docs/architecture.md')}`,
    });
    expect(res.statusCode).toBe(200);
    const doc = ContextDocText.parse(res.json());
    expect(doc).toMatchObject({ path: 'docs/architecture.md', type: 'docs', name: 'architecture.md' });
    expect(doc.text).toBe('# docs/architecture.md\n\nThe rules of docs/architecture.md.\n');
  });

  it('NFR-3: preview of an unlisted path is a 404', async () => {
    const repo = await newRepo();
    for (const p of ['README.md', 'docs/leak.md', 'node_modules/docs/a.md', '../.env', 'docs/huge.md']) {
      const res = await app.inject({
        method: 'GET',
        url: `/repos/${repo.id}/context/doc?path=${encodeURIComponent(p)}`,
      });
      expect(res.statusCode, p).toBe(404);
      expect(res.body).not.toContain('sk-leaked');
    }
  });

  it('AC-7: saves the agent paths in order, reads them back, other repositories unchanged', async () => {
    const repoA = await newRepo();
    const repoB = await newRepo();
    const agent = await newAgent();

    expect((await put('agents', agent.id, repoB.id, ['specs/M5.md'])).statusCode).toBe(200);
    const saved = await put('agents', agent.id, repoA.id, ['specs/M5.md', 'docs/architecture.md']);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ repo_id: repoA.id, paths: ['specs/M5.md', 'docs/architecture.md'] });
    expect((await get('agents', agent.id, repoA.id)).paths).toEqual(['specs/M5.md', 'docs/architecture.md']);

    // reorder + add (last save wins, EC-14)
    expect(
      (await put('agents', agent.id, repoA.id, ['docs/architecture.md', 'insights/2026/lessons.md', 'specs/M5.md']))
        .statusCode,
    ).toBe(200);
    expect((await get('agents', agent.id, repoA.id)).paths).toEqual([
      'docs/architecture.md',
      'insights/2026/lessons.md',
      'specs/M5.md',
    ]);
    expect((await get('agents', agent.id, repoB.id)).paths).toEqual(['specs/M5.md']);

    // the list shows who uses each doc
    const docs = (await list(repoA.id)).docs;
    expect(docs.find((x) => x.path === 'docs/architecture.md')!.used_by.agents).toEqual([
      { id: agent.id, name: agent.name },
    ]);

    // untick all
    expect((await put('agents', agent.id, repoA.id, [])).statusCode).toBe(200);
    expect((await get('agents', agent.id, repoA.id)).paths).toEqual([]);
    expect((await get('agents', agent.id, repoB.id)).paths).toEqual(['specs/M5.md']);
  });

  it('AC-8: the attachment tables hold owner, repository, path and position only', async () => {
    const cols = async (table: string) =>
      (
        await pg.handle.db.execute(
          sql`select column_name from information_schema.columns where table_name = ${table} order by column_name`,
        )
      ).map((r) => (r as { column_name: string }).column_name);
    expect(await cols('agent_context_docs')).toEqual(['agent_id', 'path', 'position', 'repo_id']);
    expect(await cols('skill_context_docs')).toEqual(['path', 'position', 'repo_id', 'skill_id']);

    const repo = await newRepo();
    const agent = await newAgent();
    await put('agents', agent.id, repo.id, ['docs/architecture.md']);
    const rows = await pg.handle.db
      .select()
      .from(t.agentContextDocs)
      .where(eq(t.agentContextDocs.agentId, agent.id));
    expect(rows).toEqual([{ agentId: agent.id, repoId: repo.id, path: 'docs/architecture.md', position: 0 }]);
    expect(JSON.stringify(rows)).not.toContain('The rules of');
  });

  it('AC-11: saves a skill\'s paths per repository and agents using it show as users', async () => {
    const repo = await newRepo();
    const other = await newRepo();
    const skill = await newSkill();
    const agent = await newAgent();
    await pg.handle.db.insert(t.agentSkills).values({ agentId: agent.id, skillId: skill.id, order: 0 });
    // the agent also attaches one doc directly: still counted once (G-8)
    await put('agents', agent.id, repo.id, ['specs/M5.md']);

    const res = await put('skills', skill.id, repo.id, ['specs/M5.md', 'docs/architecture.md']);
    expect(res.statusCode).toBe(200);
    expect((await get('skills', skill.id, repo.id)).paths).toEqual(['specs/M5.md', 'docs/architecture.md']);
    expect((await get('skills', skill.id, other.id)).paths).toEqual([]);

    const docs = (await list(repo.id)).docs;
    const m5 = docs.find((x) => x.path === 'specs/M5.md')!;
    expect(m5.used_by.skills).toEqual([{ id: skill.id, name: skill.name }]);
    expect(m5.used_by.agents).toEqual([{ id: agent.id, name: agent.name }]);
  });

  it('NFR-3: saving an unlisted path is rejected; an attached missing path survives a re-save', async () => {
    const repo = await newRepo();
    const agent = await newAgent();
    for (const p of ['README.md', 'docs/leak.md', 'node_modules/docs/a.md', '../.env', 'docs/huge.md']) {
      const res = await put('agents', agent.id, repo.id, [p]);
      expect(res.statusCode, p).toBe(422);
    }
    expect((await get('agents', agent.id, repo.id)).paths).toEqual([]);

    write(root(), 'docs/temp.md', '# temporary');
    expect((await put('agents', agent.id, repo.id, ['docs/temp.md', 'specs/M5.md'])).statusCode).toBe(200);
    unlinkSync(path.join(root(), 'docs/temp.md'));
    // reorder keeps the now-missing path
    const res = await put('agents', agent.id, repo.id, ['specs/M5.md', 'docs/temp.md']);
    expect(res.statusCode).toBe(200);
    expect((await get('agents', agent.id, repo.id)).paths).toEqual(['specs/M5.md', 'docs/temp.md']);
  });

  it('unknown owners or repositories are 404, bad bodies 422', async () => {
    const repo = await newRepo();
    const agent = await newAgent();
    const ghost = '00000000-0000-4000-8000-000000000000';
    expect((await put('agents', ghost, repo.id, [])).statusCode).toBe(404);
    expect((await put('skills', ghost, repo.id, [])).statusCode).toBe(404);
    expect((await put('agents', agent.id, ghost, [])).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/repos/${ghost}/context` })).statusCode).toBe(404);
    expect((await put('agents', agent.id, repo.id, ['specs/M5.md', 'specs/M5.md'])).statusCode).toBe(422);
  });

  it('EC-18: deleting an agent, a skill or a repository deletes its attachments', async () => {
    const db = pg.handle.db;
    const repo = await newRepo();
    const keep = await newRepo();
    const agent = await newAgent();
    const skill = await newSkill();
    await put('agents', agent.id, repo.id, ['specs/M5.md']);
    await put('skills', skill.id, repo.id, ['specs/M5.md']);
    const agent2 = await newAgent();
    await put('agents', agent2.id, repo.id, ['specs/M5.md']);
    await put('agents', agent2.id, keep.id, ['specs/M5.md']);

    expect((await app.inject({ method: 'DELETE', url: `/agents/${agent.id}` })).statusCode).toBeLessThan(300);
    expect(await db.select().from(t.agentContextDocs).where(eq(t.agentContextDocs.agentId, agent.id))).toEqual([]);

    await db.delete(t.skills).where(eq(t.skills.id, skill.id));
    expect(await db.select().from(t.skillContextDocs).where(eq(t.skillContextDocs.skillId, skill.id))).toEqual([]);

    await db.delete(t.repos).where(eq(t.repos.id, repo.id));
    expect(await db.select().from(t.agentContextDocs).where(eq(t.agentContextDocs.repoId, repo.id))).toEqual([]);
    expect(
      await db
        .select()
        .from(t.agentContextDocs)
        .where(and(eq(t.agentContextDocs.agentId, agent2.id), eq(t.agentContextDocs.repoId, keep.id))),
    ).toHaveLength(1);
  });
});
