import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { RunTrace } from '@devdigest/shared';
import { renderContextBlock } from '@devdigest/reviewer-core';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildTestApp as buildApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { runBus } from '../src/platform/sse.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import type { Tokenizer } from '../src/adapters/tokenizer/index.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[reviews-context] Docker not available — skipping integration tests.');
}

/**
 * M5 — a review run adds the agent's attached project-context documents (then
 * its enabled skills'), read whole from the clone, as `## Project context`;
 * the trace records `specs_read` and one `project_context` entry per document.
 * Zero extra model calls; a missing file or a missing clone never fails a run.
 */

const DIFF = `diff --git a/src/api/users.ts b/src/api/users.ts
--- a/src/api/users.ts
+++ b/src/api/users.ts
@@ -1,2 +1,3 @@
 import { router } from './router';
+import { db } from '../db/client';
 export const users = router();`;

const APPROVE = { verdict: 'approve', summary: 'ok', score: 100, findings: [] };

const DOCS: Record<string, string> = {
  'docs/a.md': '# A\n\nThe `api/` module must not import `db/` directly.\n',
  'docs/b.md': '# B\n\nAmounts are integer cents.\n',
  'specs/c.md': '# C\n\nEvery route validates params with zod.\n',
  'specs/d.md': '# D\n\nDISABLED-SKILL-DOC\n',
  'docs/e.md': '# E\n\nOTHER-REPO-DOC\n',
  'docs/unattached.md': '# U\n\nUNATTACHED-MARKER\n',
  'docs/cancel.md': '# Cancel\n\nCANCEL-ME\n',
};

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

d('M5 reviews + project context (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let cloneRoot: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    cloneRoot = mkdtempSync(path.join(tmpdir(), 'dd-reviews-context-'));
    for (const [rel, text] of Object.entries(DOCS)) writeDoc(rel, text);
  });
  afterAll(async () => {
    await pg?.stop();
    if (cloneRoot) rmSync(cloneRoot, { recursive: true, force: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function writeDoc(rel: string, text: string) {
    mkdirSync(path.dirname(path.join(cloneRoot, rel)), { recursive: true });
    writeFileSync(path.join(cloneRoot, rel), text);
  }

  function makeApp(reviewLlm: MockLLMProvider, tokenizer?: Tokenizer) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        github: new MockGitHubClient(),
        llm: { openai: reviewLlm },
        ...(tokenizer ? { tokenizer } : {}),
      },
    });
  }

  type App = Awaited<ReturnType<typeof makeApp>>;

  async function setup(app: App, clonePath: string | null = cloneRoot) {
    const db = pg.handle.db;
    const n = ++seq;
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: `Ctx agent ${n}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'x' },
      })
    ).json() as { id: string };
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: `ctx-rev-${n}`, fullName: `acme/ctx-rev-${n}`, clonePath })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 500 + n,
        title: 'Load users',
        author: 'dev',
        branch: 'feat/users',
        base: 'main',
        headSha: `sha-ctx-${n}`,
        status: 'needs_review',
      })
      .returning();
    return { agent, repo: repo!, pr: pr! };
  }

  async function attach(app: App, kind: 'agents' | 'skills', id: string, repoId: string, paths: string[]) {
    const res = await app.inject({
      method: 'PUT',
      url: `/${kind}/${id}/context`,
      payload: { repo_id: repoId, paths },
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function newSkill(linkTo: string, opts: { order: number; enabledOnAgent?: boolean }) {
    const n = ++seq;
    const [skill] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId, name: `ctx-rev-skill-${n}`, description: 'd', type: 'custom', source: 'manual', body: 'b' })
      .returning();
    await pg.handle.db.insert(t.agentSkills).values({
      agentId: linkTo,
      skillId: skill!.id,
      order: opts.order,
      enabled: opts.enabledOnAgent ?? true,
    });
    return skill!;
  }

  async function runAndTrace(app: App, prId: string, agentId: string) {
    const db = pg.handle.db;
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/review`, payload: { agentId } });
    expect(res.statusCode).toBe(200);
    const runs = await waitForPrRuns(db, prId, { expected: 1 });
    let traceRow: { trace: unknown } | undefined;
    for (let i = 0; i < 200 && !traceRow; i++) {
      [traceRow] = await db.select().from(t.runTraces).where(eq(t.runTraces.runId, runs[0]!.id));
      if (!traceRow) await new Promise((r) => setTimeout(r, 25));
    }
    return { run: runs[0]!, trace: RunTrace.parse(traceRow!.trace), raw: traceRow!.trace as Record<string, unknown> };
  }

  function reviewUser(llm: MockLLMProvider): string {
    const call = llm.calls.find((c) => c.method === 'completeStructured');
    return (call!.req as { messages: { content: string }[] }).messages[1]!.content;
  }

  const logHas = (trace: RunTrace, msg: string) => trace.log.some((l) => l.msg === msg);

  it('AC-12: agent docs, then enabled skills\' docs, each path once; disabled skills and other repos excluded', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app);
    const other = await setup(app);
    const enabled = await newSkill(agent.id, { order: 0 });
    const disabled = await newSkill(agent.id, { order: 1, enabledOnAgent: false });
    await attach(app, 'agents', agent.id, repo.id, ['docs/a.md', 'docs/b.md']);
    await attach(app, 'skills', enabled.id, repo.id, ['docs/b.md', 'specs/c.md']);
    await attach(app, 'skills', disabled.id, repo.id, ['specs/d.md']);
    await attach(app, 'agents', agent.id, other.repo.id, ['docs/e.md']);

    const { run, trace } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('done');
    expect(trace.specs_read).toEqual(['docs/a.md', 'docs/b.md', 'specs/c.md']);
    expect(trace.project_context!.map((e) => [e.path, e.source, e.type])).toEqual([
      ['docs/a.md', 'agent', 'docs'],
      ['docs/b.md', 'agent', 'docs'],
      ['specs/c.md', enabled.name, 'specs'],
    ]);
    const user = reviewUser(llm);
    const ia = user.indexOf('<untrusted source="docs/a.md">');
    const ib = user.indexOf('<untrusted source="docs/b.md">');
    const ic = user.indexOf('<untrusted source="specs/c.md">');
    expect(ia).toBeGreaterThan(user.indexOf('## Project context'));
    expect(ib).toBeGreaterThan(ia);
    expect(ic).toBeGreaterThan(ib);
    expect(user).not.toContain('DISABLED-SKILL-DOC');
    expect(user).not.toContain('OTHER-REPO-DOC');
    expect(user.split('<untrusted source="docs/b.md">').length - 1).toBe(1);
  });

  it('AC-13: a matching document nobody attached never enters the prompt', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app);
    await attach(app, 'agents', agent.id, repo.id, ['docs/a.md']);
    const { trace } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(trace.prompt_assembly.user).toContain('The `api/` module must not import `db/` directly.');
    expect(trace.prompt_assembly.user).not.toContain('UNATTACHED-MARKER');
    expect(reviewUser(llm)).not.toContain('UNATTACHED-MARKER');
  });

  it('AC-16: a cloned repository with nothing attached → no section, no trace key, no project-context log line', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, pr } = await setup(app);
    const { run, trace } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('done');
    expect(trace.prompt_assembly.user).not.toContain('## Project context');
    expect(trace.project_context ?? undefined).toBeUndefined();
    expect(trace.specs_read).toEqual([]);
    expect(trace.log.some((l) => l.msg.startsWith('project context:'))).toBe(false);
  });

  it('AC-17: project context adds no model call — one call per single-pass run', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app);
    await attach(app, 'agents', agent.id, repo.id, ['docs/a.md', 'docs/b.md', 'specs/c.md']);
    const { run, trace } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('done');
    expect(trace.specs_read).toHaveLength(3);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]!.method).toBe('completeStructured');
  });

  it('AC-18: a deleted attached file is skipped, logged and recorded missing; the run is done', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app);
    writeDoc('docs/gone.md', '# soon gone');
    await attach(app, 'agents', agent.id, repo.id, ['docs/gone.md', 'docs/a.md']);
    unlinkSync(path.join(cloneRoot, 'docs/gone.md'));

    const { run, trace } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('done');
    expect(trace.specs_read).toEqual(['docs/a.md']);
    expect(trace.project_context![0]).toEqual({
      path: 'docs/gone.md',
      type: 'docs',
      source: 'agent',
      tokens: 0,
      status: 'missing',
      text: null,
    });
    expect(trace.project_context![1]!.status).toBe('included');
    expect(logHas(trace, 'project context: docs/gone.md is missing or unreadable — skipped')).toBe(true);
    expect(reviewUser(llm)).not.toContain('source="docs/gone.md"');
  });

  it('AC-19: every document is added whole, with no budget; one log line with count and total tokens', async () => {
    const big = (tag: string) =>
      Array.from({ length: 800 }, (_, i) => `${tag} rule ${i}: the api module must not import db directly.`).join('\n');
    const bigDocs = ['docs/big-1.md', 'docs/big-2.md', 'specs/big-3.md'];
    bigDocs.forEach((p, i) => writeDoc(p, big(`DOC${i + 1}`)));

    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app);
    await attach(app, 'agents', agent.id, repo.id, bigDocs);
    const { run, trace } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('done');
    const user = reviewUser(llm);
    bigDocs.forEach((p, i) => expect(user).toContain(`<untrusted source="${p}">\n${big(`DOC${i + 1}`)}\n</untrusted>`));
    const total = trace.project_context!.reduce((n, e) => n + e.tokens, 0);
    expect(total).toBeGreaterThan(25_000);
    expect(logHas(trace, `project context: 3 document(s), ≈${total} tokens`)).toBe(true);
    expect(trace.log.filter((l) => l.msg.startsWith('project context:'))).toHaveLength(1);
  });

  it('AC-20: no clone → no section, a skip line, and the run proceeds', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app, null);
    // attachments saved earlier (the clone has since gone)
    await pg.handle.db
      .insert(t.agentContextDocs)
      .values({ agentId: agent.id, repoId: repo.id, path: 'docs/a.md', position: 0 });

    const { run, trace, raw } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('done');
    expect(reviewUser(llm)).not.toContain('## Project context');
    expect(trace.prompt_assembly.specs).toBeNull();
    expect(trace.specs_read).toEqual([]);
    expect('project_context' in raw).toBe(false);
    expect(logHas(trace, 'project context: skipped — repository not cloned')).toBe(true);
  });

  it('AC-21: the trace holds specs_read and one entry per document with the exact block sent', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm);
    const { agent, repo, pr } = await setup(app);
    await attach(app, 'agents', agent.id, repo.id, ['specs/c.md', 'docs/a.md']);
    const { trace, raw } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(RunTrace.safeParse(raw).success).toBe(true);
    expect(trace.specs_read).toEqual(['specs/c.md', 'docs/a.md']);
    const user = reviewUser(llm);
    for (const e of trace.project_context!) {
      expect(e).toMatchObject({ source: 'agent', status: 'included' });
      expect(e.tokens).toBeGreaterThan(0);
      expect(e.text).toBe(renderContextBlock({ path: e.path, text: DOCS[e.path]! }));
      expect(user).toContain(e.text!);
    }
    expect(trace.project_context!.map((e) => e.type)).toEqual(['specs', 'docs']);
  });

  it('AC-21: a run cancelled after resolution keeps its project-context entries', async () => {
    let cancelNow = false;
    const tokenizer: Tokenizer = {
      count: (text) => {
        if (text.includes('CANCEL-ME')) cancelNow = true;
        return Math.ceil(text.length / 4);
      },
    };
    vi.spyOn(runBus, 'isCancelled').mockImplementation(() => cancelNow);
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await makeApp(llm, tokenizer);
    const { agent, repo, pr } = await setup(app);
    await attach(app, 'agents', agent.id, repo.id, ['docs/a.md', 'docs/cancel.md']);
    cancelNow = false; // the list call during attach may have counted it

    const { run, trace, raw } = await runAndTrace(app, pr.id, agent.id);
    await app.close();

    expect(run.status).toBe('cancelled');
    expect(llm.calls).toHaveLength(0);
    expect(RunTrace.safeParse(raw).success).toBe(true);
    expect(trace.specs_read).toEqual(['docs/a.md', 'docs/cancel.md']);
    expect(trace.project_context!.map((e) => [e.path, e.status])).toEqual([
      ['docs/a.md', 'included'],
      ['docs/cancel.md', 'included'],
    ]);
  });
});
