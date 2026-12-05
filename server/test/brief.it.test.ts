import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import {
  PrBriefResponse,
  type StructuredRequest,
  type StructuredResult,
} from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import type { BlastResult, RepoIntel } from '../src/modules/repo-intel/types.js';
import { buildBriefService } from '../src/modules/brief/routes.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[brief] Docker not available — skipping integration tests.');
}

/**
 * M5 PR Brief (specs/M5-pr-brief.md): GET / POST /pulls/:id/brief against a real
 * Postgres with the LLM mocked. The default `risk_brief` model is openai/gpt-4.1.
 */

const MARKER = 'BRIEF_BODY_MARKER';
const PATCH = ['@@ -1,2 +1,4 @@ export const config', ' const a = 1;', `+const KEY = "${MARKER}";`, '+const b = 2;'].join('\n');

const OUTPUT = {
  summary: 'Adds a key to config.',
  risks: [
    {
      kind: 'security',
      title: 'Key in config',
      explanation: 'A literal key is committed.',
      severity: 'high',
      file_refs: ['src/config.ts:2', 'src/invented.ts'],
    },
  ],
  review_focus: [
    { file: 'src/config.ts', line: 2, reason: 'The new key.' },
    { file: 'src/invented.ts', line: 1, reason: 'Made up.' },
  ],
};

const DOCS: Record<string, string> = {
  'docs/a.md': '# A\n\nDOC-A-TEXT\n',
  'docs/b.md': '# B\n\nDOC-B-TEXT\n',
  'docs/c.md': '# C\n\nDOC-C-DISABLED\n',
};

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/** A provider whose structured call waits, then answers (or fails). */
class SlowLLM extends MockLLMProvider {
  constructor(
    private readonly delayMs: number,
    private readonly fail = false,
  ) {
    super('openai', { structuredBySchema: { PrBriefOutput: OUTPUT } });
  }
  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.fail) {
      this.calls.push({ method: 'completeStructured', req });
      throw new Error('upstream 500');
    }
    return super.completeStructured(req);
  }
}

function blastStub(result: Partial<BlastResult>): RepoIntel {
  return {
    getBlastRadius: async () => ({
      changedSymbols: [],
      callers: [],
      impactedEndpoints: [],
      source: 'index',
      ...result,
    }),
  } as unknown as RepoIntel;
}

const structuredCalls = (llm: MockLLMProvider) =>
  llm.calls.filter((c) => c.method === 'completeStructured').map((c) => c.req as StructuredRequest<unknown>);

d('M5 PR brief (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let cloneRoot: string;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    cloneRoot = mkdtempSync(path.join(tmpdir(), 'dd-brief-'));
    for (const [rel, text] of Object.entries(DOCS)) {
      mkdirSync(path.dirname(path.join(cloneRoot, rel)), { recursive: true });
      writeFileSync(path.join(cloneRoot, rel), text);
    }
  });
  afterAll(async () => {
    await pg?.stop();
    if (cloneRoot) rmSync(cloneRoot, { recursive: true, force: true });
  });

  function makeApp(
    opts: {
      llm?: Record<string, MockLLMProvider>;
      repoIntel?: RepoIntel;
      nodeEnv?: string;
    } = {},
  ) {
    return buildTestApp({
      config: { ...config(), ...(opts.nodeEnv ? { nodeEnv: opts.nodeEnv } : {}) },
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient(),
        ...(opts.llm ? { llm: opts.llm } : {}),
        ...(opts.repoIntel ? { repoIntel: opts.repoIntel } : {}),
      },
    });
  }

  const goodLlm = () => new MockLLMProvider('openai', { structuredBySchema: { PrBriefOutput: OUTPUT } });

  async function newPull(opts: { files?: boolean; clonePath?: string | null; ws?: string } = {}) {
    const db = pg.handle.db;
    const n = ++seq;
    const ws = opts.ws ?? workspaceId;
    const [repo] = await db
      .insert(t.repos)
      .values({
        workspaceId: ws,
        owner: 'acme',
        name: `brief-${n}`,
        fullName: `acme/brief-${n}`,
        clonePath: opts.clonePath === undefined ? null : opts.clonePath,
      })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId: repo!.id,
        number: 700 + n,
        title: 'Add a config key',
        author: 'dev',
        branch: `feat/brief-${n}`,
        base: 'main',
        headSha: `sha-brief-${n}`,
        status: 'needs_review',
        body: 'Adds a key to config.',
      })
      .returning();
    if (opts.files !== false) {
      await db.insert(t.prFiles).values([
        { prId: pr!.id, path: 'src/config.ts', additions: 2, deletions: 0, patch: PATCH },
        { prId: pr!.id, path: 'src/other.ts', additions: 1, deletions: 1, patch: '@@ -5,1 +5,1 @@\n-x\n+y' },
      ]);
    }
    return { repo: repo!, pr: pr! };
  }

  async function storedRow(prId: string) {
    const [row] = await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));
    return row;
  }

  it('AC-9: one completeStructured call with the risk_brief model; the response parses and is stored', async () => {
    const { pr } = await newPull();
    const llm = goodLlm();
    const app = await makeApp({ llm: { openai: llm } });
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
    await app.close();
    expect(res.statusCode, res.body).toBe(200);

    const calls = structuredCalls(llm);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.schemaName).toBe('PrBriefOutput');
    expect(calls[0]!.model).toBe('gpt-4.1');
    expect(calls[0]!.messages.map((m) => m.content).join('\n')).not.toContain(MARKER);

    const body = PrBriefResponse.parse(res.json());
    expect(body.stale).toBe(false);
    expect(body.brief).toMatchObject({
      summary: OUTPUT.summary,
      head_sha: pr.headSha,
      provider: 'openai',
      model: 'gpt-4.1',
      review_focus: [{ file: 'src/config.ts', line: 2, reason: 'The new key.' }],
      usage: { tokens_in: 100, tokens_out: 50, cost_usd: 0.001 },
      history: { history: [] },
    });
    expect(body.brief!.risks.risks[0]!.file_refs).toEqual(['src/config.ts:2']);
    expect(body.brief!.facts.dropped).toEqual({ risk_refs: 1, risks: 0, focus: 1 });
    expect(body.brief!.usage.input_tokens).toBeGreaterThan(0);
    expect(body.brief!.usage.input_tokens).toBeLessThanOrEqual(8_000);
    expect((await storedRow(pr.id))!.json).toEqual(body.brief);
  });

  it('AC-9: a workspace risk_brief override is the model the call carries', async () => {
    const { pr } = await newPull();
    const openrouter = new MockLLMProvider('openai', { structuredBySchema: { PrBriefOutput: OUTPUT } });
    const openai = goodLlm();
    const app = await makeApp({ llm: { openai, openrouter } });
    const put = await app.inject({
      method: 'PUT',
      url: '/settings',
      payload: { feature_models: { risk_brief: { provider: 'openrouter', model: 'z-ai/glm-4.7-flash' } } },
    });
    expect(put.statusCode, put.body).toBe(200);
    try {
      const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
      expect(res.statusCode, res.body).toBe(200);
      expect(structuredCalls(openai)).toHaveLength(0);
      const calls = structuredCalls(openrouter);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.model).toBe('z-ai/glm-4.7-flash');
      expect(PrBriefResponse.parse(res.json()).brief).toMatchObject({
        provider: 'openrouter',
        model: 'z-ai/glm-4.7-flash',
      });
    } finally {
      await app.inject({
        method: 'PUT',
        url: '/settings',
        payload: { feature_models: { risk_brief: { provider: 'openai', model: 'gpt-4.1' } } },
      });
      await app.close();
    }
  });

  it('AC-10: documents of enabled agents and their enabled skills are read once, in agent order; a disabled agent is not', async () => {
    const llm = goodLlm();
    const app = await makeApp({ llm: { openai: llm } });
    const { repo, pr } = await newPull({ clonePath: cloneRoot });
    const newAgent = async (name: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/agents',
          payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'x' },
        })
      ).json() as { id: string };
    const attach = async (kind: 'agents' | 'skills', id: string, paths: string[]) => {
      const res = await app.inject({
        method: 'PUT',
        url: `/${kind}/${id}/context`,
        payload: { repo_id: repo.id, paths },
      });
      expect(res.statusCode, res.body).toBe(200);
    };
    const first = await newAgent(`Brief agent A ${seq}`);
    const second = await newAgent(`Brief agent B ${seq}`);
    const disabled = await newAgent(`Brief agent C ${seq}`);
    await attach('agents', first.id, ['docs/a.md']);
    await attach('agents', second.id, ['docs/a.md']);
    const [skill] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId, name: `brief-skill-${seq}`, description: 'd', type: 'custom', source: 'manual', body: 'b' })
      .returning();
    await pg.handle.db.insert(t.agentSkills).values({ agentId: second.id, skillId: skill!.id, order: 0, enabled: true });
    await attach('skills', skill!.id, ['docs/b.md']);
    await attach('agents', disabled.id, ['docs/c.md']);
    await pg.handle.db.update(t.agents).set({ enabled: false }).where(eq(t.agents.id, disabled.id));

    try {
      const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
      expect(res.statusCode, res.body).toBe(200);
      const brief = PrBriefResponse.parse(res.json()).brief!;
      expect(brief.facts.specs).toEqual({
        status: 'used',
        reason: null,
        paths: ['docs/a.md', 'docs/b.md'],
        missing: [],
      });
      const user = structuredCalls(llm)[0]!.messages[1]!.content;
      expect(user).toContain('DOC-A-TEXT');
      expect(user).toContain('DOC-B-TEXT');
      expect(user).not.toContain('DOC-C-DISABLED');
      expect(user.match(/DOC-A-TEXT/g)).toHaveLength(1);
    } finally {
      // Leave the workspace's other tests without these agents' documents.
      for (const a of [first, second]) {
        await pg.handle.db.update(t.agents).set({ enabled: false }).where(eq(t.agents.id, a.id));
      }
      await app.close();
    }
  });

  it('AC-12: no intent row and a degraded blast → brief stored with one call; both sources unavailable with reasons', async () => {
    const { pr } = await newPull();
    const llm = goodLlm();
    const app = await makeApp({
      llm: { openai: llm },
      repoIntel: blastStub({ degraded: true, reason: 'index_failed', source: 'fallback' }),
    });
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
    await app.close();
    expect(res.statusCode, res.body).toBe(200);
    expect(structuredCalls(llm)).toHaveLength(1);
    expect(llm.calls.filter((c) => c.method !== 'completeStructured')).toHaveLength(0);
    const brief = PrBriefResponse.parse(res.json()).brief!;
    expect(brief.facts.intent).toEqual({ status: 'unavailable', reason: 'none' });
    expect(brief.facts.blast).toEqual({ status: 'unavailable', reason: 'index_failed' });
    expect(brief.facts.specs).toMatchObject({ status: 'unavailable', reason: 'not_cloned' });
    expect(brief.intent).toBeNull();
    expect(brief.blast).toBeNull();
    expect(await storedRow(pr.id)).toBeDefined();
    const [intentRow] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr.id));
    expect(intentRow).toBeUndefined();
  });

  it('AC-12: a used blast and a stored intent feed the brief; a Blast caller file is a valid path', async () => {
    const { pr } = await newPull();
    await pg.handle.db.insert(t.prIntent).values({
      prId: pr.id,
      summary: 'Adds a key.',
      inScope: ['config'],
      outOfScope: [],
      confidence: 'high',
      status: 'ok',
    });
    const llm = new MockLLMProvider('openai', {
      structuredBySchema: {
        PrBriefOutput: { ...OUTPUT, review_focus: [{ file: 'src/router.ts', line: 99, reason: 'Caller.' }] },
      },
    });
    const app = await makeApp({
      llm: { openai: llm },
      repoIntel: blastStub({
        changedSymbols: [{ name: 'config', file: 'src/config.ts', kind: 'const' }],
        callers: [{ file: 'src/router.ts', symbol: 'router', viaSymbol: 'config', line: 23, rank: 1 }],
        degraded: false,
      }),
    });
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
    await app.close();
    expect(res.statusCode, res.body).toBe(200);
    const brief = PrBriefResponse.parse(res.json()).brief!;
    expect(brief.facts.intent).toEqual({ status: 'used', reason: null });
    expect(brief.facts.blast).toEqual({ status: 'used', reason: null });
    expect(brief.intent).toEqual({ summary: 'Adds a key.', in_scope: ['config'], out_of_scope: [] });
    expect(brief.blast?.downstream[0]!.callers).toEqual([{ name: 'router', file: 'src/router.ts', line: 23 }]);
    expect(brief.review_focus).toEqual([{ file: 'src/router.ts', line: 23, reason: 'Caller.' }]);
    expect(brief.facts.lines_snapped).toBe(1);
  });

  it('AC-15: a failing model → 502, the previous brief unchanged; no openai key → error naming it, no row', async () => {
    const { pr } = await newPull();
    const ok = await makeApp({ llm: { openai: goodLlm() } });
    expect((await ok.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` })).statusCode).toBe(200);
    await ok.close();
    const before = await storedRow(pr.id);

    const failing = new SlowLLM(0, true);
    const app = await makeApp({ llm: { openai: failing } });
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
    await app.close();
    expect(res.statusCode).toBe(502);
    expect(res.json().error.message).toContain('upstream 500');
    expect(structuredCalls(failing)).toHaveLength(1);
    expect(await storedRow(pr.id)).toEqual(before);

    const { pr: fresh } = await newPull();
    const noKey = await makeApp();
    const res2 = await noKey.inject({ method: 'POST', url: `/pulls/${fresh.id}/brief` });
    await noKey.close();
    expect(res2.statusCode).toBe(500);
    expect(res2.json().error.message).toContain('OPENAI_API_KEY');
    expect(await storedRow(fresh.id)).toBeUndefined();
  });

  it('AC-16: a PR without stored files → 409 and no model call', async () => {
    const { pr } = await newPull({ files: false });
    const llm = goodLlm();
    const app = await makeApp({ llm: { openai: llm } });
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
    await app.close();
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/no stored files/);
    expect(llm.calls).toHaveLength(0);
  });

  it('AC-17: GET makes no model call; stale after the head SHA changes; a corrupt row is no brief', async () => {
    const { pr } = await newPull();
    const llm = goodLlm();
    const app = await makeApp({ llm: { openai: llm } });
    try {
      expect((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/brief` })).json()).toEqual({
        brief: null,
        stale: false,
      });
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
      llm.calls = [];

      const fresh = PrBriefResponse.parse((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/brief` })).json());
      expect(fresh.stale).toBe(false);
      expect(fresh.brief?.head_sha).toBe(pr.headSha);

      await pg.handle.db.update(t.pullRequests).set({ headSha: 'new-sha' }).where(eq(t.pullRequests.id, pr.id));
      const stale = PrBriefResponse.parse((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/brief` })).json());
      expect(stale.stale).toBe(true);
      expect(stale.brief?.summary).toBe(OUTPUT.summary);

      await pg.handle.db.update(t.prBrief).set({ json: { broken: true } }).where(eq(t.prBrief.prId, pr.id));
      expect((await app.inject({ method: 'GET', url: `/pulls/${pr.id}/brief` })).json()).toEqual({
        brief: null,
        stale: false,
      });
      expect(llm.calls).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it('AC-21: two concurrent POSTs share one model call and get equal bodies', async () => {
    const { pr } = await newPull();
    const llm = new SlowLLM(200);
    const app = await makeApp({ llm: { openai: llm } });
    const [a, b] = await Promise.all([
      app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` }),
      app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` }),
    ]);
    await app.close();
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(structuredCalls(llm)).toHaveLength(1);
    expect(a.json()).toEqual(b.json());
  });

  it('AC-22: one "pr brief" log line with ids, model, tokens, calls, sources and counts', async () => {
    const { pr } = await newPull();
    const app = await makeApp({ llm: { openai: goodLlm() } });
    const lines: { obj: Record<string, unknown>; msg?: string }[] = [];
    const log = { info: (obj: unknown, msg?: string) => lines.push({ obj: obj as Record<string, unknown>, msg }) };
    try {
      await buildBriefService(app.container).generate(workspaceId, pr.id, log);
    } finally {
      await app.close();
    }
    const brief = lines.filter((l) => l.msg === 'pr brief');
    expect(brief).toHaveLength(1);
    expect(brief[0]!.obj).toMatchObject({
      prId: pr.id,
      provider: 'openai',
      model: 'gpt-4.1',
      model_calls: 1,
      sources: { intent: 'unavailable', blast: 'unavailable', specs: 'unavailable' },
      sources_used: [],
      dropped: { risk_refs: 1, risks: 0, focus: 1 },
      lines_snapped: 0,
      shortened: [],
      files_omitted: 0,
    });
    expect(brief[0]!.obj.input_tokens).toEqual(expect.any(Number));
    expect(JSON.stringify(brief[0]!.obj)).not.toContain('Adds a key to config.');
  });

  it('NFR-5: the 11th POST in a minute → 429', async () => {
    const { pr } = await newPull({ files: false });
    const app = await makeApp({ llm: { openai: goodLlm() }, nodeEnv: 'production' });
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` })).statusCode);
    }
    await app.close();
    expect(codes.slice(0, 10).every((c) => c === 409)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('a PR of another workspace → 404 on GET and POST', async () => {
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'brief-other' }).returning();
    const { pr } = await newPull({ ws: other!.id });
    const llm = goodLlm();
    const app = await makeApp({ llm: { openai: llm } });
    const get = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/brief` });
    const post = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/brief` });
    await app.close();
    expect(get.statusCode).toBe(404);
    expect(post.statusCode).toBe(404);
    expect(llm.calls).toHaveLength(0);
  });
});
