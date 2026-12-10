import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { EvalCaseDetail, EvalCaseList, EvalCaseSaveResult, EvalCaseTarget, type UnifiedDiff } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitClient } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[evals-cases] Docker not available — skipping integration tests.');
}

/**
 * SPEC-03 — eval-case routes against a real Postgres: turn a finding into a case (AC-3 – AC-8a),
 * the dataset routes (AC-6, AC-10 – AC-12), workspace scoping (NFR-5), EC-4, EC-7, EC-8.
 * Reviews and findings are seeded directly (server INSIGHTS 2026-11-20). Git throws, so the diff
 * comes from `pr_files` unless a test passes its own git diff.
 */

const PATCH_CONFIG = [
  '@@ -10,3 +10,5 @@ export const config = {',
  '   port: 3000,',
  '+  stripeKey: "sk_live_xxx",',
  '+  region: "eu",',
  '   redisUrl: x,',
  ' };',
].join('\n');
const PATCH_DB = ['@@ -1,2 +1,3 @@', ' import { sql } from "db";', '+const q = sql(`select ${id}`);', ' export {};'].join(
  '\n',
);

class NoCloneGit extends MockGitClient {
  override async diff(): Promise<UnifiedDiff> {
    throw new Error('repo not cloned');
  }
}

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

d('SPEC-03 eval cases (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: FastifyInstance;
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
    app = await makeApp();
  });
  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  function makeApp(git: MockGitClient = new NoCloneGit()) {
    return buildTestApp({ config: config(), db: pg.handle.db, overrides: { git } });
  }

  const db = () => pg.handle.db;

  async function newAgent(ws = workspaceId) {
    const n = ++seq;
    const [agent] = await db()
      .insert(t.agents)
      .values({
        workspaceId: ws,
        name: `eval-agent-${n}`,
        provider: 'openai',
        model: 'gpt-4.1',
        systemPrompt: 'Review.',
      })
      .returning();
    return agent!;
  }

  async function newPull(opts: { ws?: string; patches?: Record<string, string>; body?: string } = {}) {
    const n = ++seq;
    const ws = opts.ws ?? workspaceId;
    const [repo] = await db()
      .insert(t.repos)
      .values({ workspaceId: ws, owner: 'acme', name: `evals-${n}`, fullName: `acme/evals-${n}` })
      .returning();
    const [pr] = await db()
      .insert(t.pullRequests)
      .values({
        workspaceId: ws,
        repoId: repo!.id,
        number: 900 + n,
        title: 'Add config',
        author: 'dev',
        branch: `feat/evals-${n}`,
        base: 'main',
        headSha: `abcdef${n}0123456789`,
        status: 'needs_review',
        body: opts.body ?? 'Adds a Stripe key to config.',
      })
      .returning();
    const patches = opts.patches ?? { 'src/config.ts': PATCH_CONFIG, 'src/db.ts': PATCH_DB };
    const files = Object.entries(patches).map(([path, patch]) => ({
      prId: pr!.id,
      path,
      additions: 2,
      deletions: 0,
      patch,
    }));
    if (files.length > 0) await db().insert(t.prFiles).values(files);
    return { repo: repo!, pr: pr! };
  }

  async function newFinding(
    prId: string,
    agentId: string | null,
    opts: {
      state?: 'accepted' | 'dismissed' | 'open';
      file?: string;
      start?: number;
      end?: number;
      kind?: string;
      ws?: string;
    } = {},
  ) {
    const [review] = await db()
      .insert(t.reviews)
      .values({ workspaceId: opts.ws ?? workspaceId, prId, agentId, kind: 'review' })
      .returning();
    const state = opts.state ?? 'accepted';
    const [finding] = await db()
      .insert(t.findings)
      .values({
        reviewId: review!.id,
        file: opts.file ?? 'src/config.ts',
        startLine: opts.start ?? 11,
        endLine: opts.end ?? 11,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hard-coded Stripe key',
        rationale: 'A live key is committed.',
        confidence: 0.9,
        kind: opts.kind ?? 'finding',
        acceptedAt: state === 'accepted' ? new Date('2026-12-01T00:00:00Z') : null,
        dismissedAt: state === 'dismissed' ? new Date('2026-12-01T00:00:00Z') : null,
      })
      .returning();
    return finding!;
  }

  function body(over: Record<string, unknown> = {}) {
    return {
      kind: 'must_find',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      title: 'Hard-coded Stripe key',
      severity: 'CRITICAL',
      ...over,
    };
  }

  const save = (findingId: string, payload: Record<string, unknown> = body(), a = app) =>
    a.inject({ method: 'POST', url: `/findings/${findingId}/eval-case`, payload });

  async function version(agentId: string) {
    const res = await app.inject({ method: 'GET', url: `/agents/${agentId}/eval-cases` });
    return EvalCaseList.parse(res.json()).dataset_version;
  }

  async function casesOf(agentId: string) {
    return db().select().from(t.evalCases).where(eq(t.evalCases.agentId, agentId));
  }

  async function expectationsOf(caseId: string) {
    return db().select().from(t.evalExpectations).where(eq(t.evalExpectations.caseId, caseId));
  }

  /** One agent, one PR, one saved must_find case. */
  async function savedCase() {
    const agent = await newAgent();
    const { pr, repo } = await newPull();
    const finding = await newFinding(pr.id, agent.id);
    const res = await save(finding.id);
    expect(res.statusCode, res.body).toBe(201);
    return { agent, pr, repo, finding, saved: EvalCaseSaveResult.parse(res.json()) };
  }

  // ---------------------------------------------------------------- AC-2 preview

  it('AC-2: the preview names the case the finding will join and saves nothing', async () => {
    const agent = await newAgent();
    const { pr, repo } = await newPull();
    const finding = await newFinding(pr.id, agent.id);

    const res = await app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case` });
    // The preview answers 200 with a new-case suggestion owner/repo#n@sha7.
    expect(res.statusCode, res.body).toBe(200);
    const target = EvalCaseTarget.parse(res.json());
    expect(target).toEqual({
      finding_id: finding.id,
      existing_case: null,
      suggested_name: `${repo.fullName}#${pr.number}@${pr.headSha.slice(0, 7)}`,
      already_in: null,
    });
    // A GET stores nothing.
    expect(await casesOf(agent.id)).toHaveLength(0);
  });

  // ---------------------------------------------------------------- AC-3 / AC-4 / AC-5

  it('AC-3: a first save creates a case with the PR diff, description, head and the linked expectation', async () => {
    const { agent, pr, repo, finding, saved } = await savedCase();

    const rows = await casesOf(agent.id);
    // Exactly one case for the agent, tied to the PR and its head commit.
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatchObject({
      workspaceId,
      ownerKind: 'agent',
      ownerId: agent.id,
      agentId: agent.id,
      sourcePrId: pr.id,
      headSha: pr.headSha,
      prDescription: 'Adds a Stripe key to config.',
    });
    // The diff snapshot is the PR's unified diff (from pr_files here), as text.
    expect(row.inputDiff).toContain('+++ b/src/config.ts');
    expect(row.inputDiff).toContain('stripeKey: "sk_live_xxx"');
    expect(row.inputDiff).toContain('+++ b/src/db.ts');
    // One expectation linked to its source finding.
    const exps = await expectationsOf(row.id);
    expect(exps).toHaveLength(1);
    expect(exps[0]).toMatchObject({
      kind: 'must_find',
      file: 'src/config.ts',
      startLine: 11,
      endLine: 11,
      source: 'finding',
      sourceFindingId: finding.id,
    });
    // The reply carries the case, the new expectation id and the dataset version.
    expect(saved.expectation_id).toBe(exps[0]!.id);
    expect(saved.case.source_pr).toEqual({ id: pr.id, number: pr.number, repo_full_name: repo.fullName });
    expect(saved.case.must_find_count).toBe(1);
    expect(saved.dataset_version).toBe(1);
  });

  it('AC-3: with a clone, the snapshot is the git diff', async () => {
    const raw = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,1 +1,2 @@',
      ' const a = 1;',
      '+const GIT_DIFF_MARKER = 2;',
    ].join('\n');
    const gitApp = await makeApp(new MockGitClient({ diff: raw }));
    const agent = await newAgent();
    const { pr } = await newPull();
    const finding = await newFinding(pr.id, agent.id, { file: 'src/app.ts', start: 2, end: 2 });
    const res = await save(finding.id, body({ file: 'src/app.ts', start_line: 2, end_line: 2 }), gitApp);
    await gitApp.close();

    // Saved against the git diff, not pr_files.
    expect(res.statusCode, res.body).toBe(201);
    const [row] = await casesOf(agent.id);
    expect(row!.inputDiff).toBe(raw);
  });

  it('AC-4: a second finding of the same PR joins the case and leaves its diff unchanged', async () => {
    const { agent, pr, saved } = await savedCase();
    const before = (await casesOf(agent.id))[0]!.inputDiff;
    // The PR's stored files change after the first save.
    await db().update(t.prFiles).set({ patch: '@@ -1,1 +1,1 @@\n-a\n+b' }).where(eq(t.prFiles.prId, pr.id));

    const second = await newFinding(pr.id, agent.id, { file: 'src/db.ts', start: 2, end: 2 });
    const res = await save(second.id, body({ file: 'src/db.ts', start_line: 2, end_line: 2 }));

    // Saved into the same case.
    expect(res.statusCode, res.body).toBe(201);
    const result = EvalCaseSaveResult.parse(res.json());
    expect(result.case.id).toBe(saved.case.id);
    // Still one case, now with two expectations.
    const rows = await casesOf(agent.id);
    expect(rows).toHaveLength(1);
    expect(await expectationsOf(rows[0]!.id)).toHaveLength(2);
    // The snapshot is the one taken on the first save.
    expect(rows[0]!.inputDiff).toBe(before);

    // The preview of a third finding now names the existing case.
    const third = await newFinding(pr.id, agent.id, { file: 'src/db.ts', start: 2, end: 2 });
    const preview = EvalCaseTarget.parse(
      (await app.inject({ method: 'GET', url: `/findings/${third.id}/eval-case` })).json(),
    );
    expect(preview.existing_case).toEqual({ id: saved.case.id, name: saved.case.name });
  });

  it('EC-4: after new commits the PR gets a new case and the old one keeps its diff', async () => {
    const { agent, pr, saved } = await savedCase();
    const oldDiff = (await casesOf(agent.id))[0]!.inputDiff;
    await db().update(t.pullRequests).set({ headSha: 'feedbeef00000000' }).where(eq(t.pullRequests.id, pr.id));
    const later = await newFinding(pr.id, agent.id);

    const res = await save(later.id);
    // A second case for the new head commit.
    expect(res.statusCode, res.body).toBe(201);
    const result = EvalCaseSaveResult.parse(res.json());
    expect(result.case.id).not.toBe(saved.case.id);
    expect(result.case.head_sha).toBe('feedbeef00000000');
    // The old case is untouched.
    const old = (await casesOf(agent.id)).find((c) => c.id === saved.case.id)!;
    expect(old.inputDiff).toBe(oldDiff);
  });

  it('AC-5: must_find is stored confirmed, must_not_flag as a draft', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const accepted = await newFinding(pr.id, agent.id);
    const dismissed = await newFinding(pr.id, agent.id, { state: 'dismissed', file: 'src/db.ts', start: 2, end: 2 });

    const a = EvalCaseSaveResult.parse((await save(accepted.id)).json());
    const b = await save(dismissed.id, body({ kind: 'must_not_flag', file: 'src/db.ts', start_line: 2, end_line: 2 }));
    expect(b.statusCode, b.body).toBe(201);
    const bResult = EvalCaseSaveResult.parse(b.json());

    const exps = await expectationsOf(a.case.id);
    // The must_find is confirmed.
    expect(exps.find((e) => e.id === a.expectation_id)!.status).toBe('confirmed');
    // The must_not_flag waits for confirmation.
    expect(exps.find((e) => e.id === bResult.expectation_id)!.status).toBe('draft');
    // The case shows the draft and counts only confirmed expectations.
    expect(bResult.case.has_draft).toBe(true);
    expect(bResult.case.must_not_flag_count).toBe(0);
  });

  // ---------------------------------------------------------------- AC-6

  it('AC-6: Confirm marks a draft confirmed and raises the dataset version', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const dismissed = await newFinding(pr.id, agent.id, { state: 'dismissed' });
    const saved = EvalCaseSaveResult.parse((await save(dismissed.id, body({ kind: 'must_not_flag' }))).json());
    const before = await version(agent.id);

    const res = await app.inject({ method: 'POST', url: `/eval-expectations/${saved.expectation_id}/confirm` });
    // The expectation comes back confirmed.
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ id: saved.expectation_id, status: 'confirmed', kind: 'must_not_flag' });
    // The dataset version went up by one.
    expect(await version(agent.id)).toBe(before + 1);
    // The case no longer has a draft and counts the must_not_flag.
    const detail = EvalCaseDetail.parse((await app.inject({ method: 'GET', url: `/eval-cases/${saved.case.id}` })).json());
    expect(detail.has_draft).toBe(false);
    expect(detail.must_not_flag_count).toBe(1);
  });

  // ---------------------------------------------------------------- AC-7

  it('AC-7: a finding saved twice is a 409 naming its case, and the preview shows it', async () => {
    const { finding, saved } = await savedCase();

    const res = await save(finding.id);
    // Conflict, with the name of the case that holds the finding.
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error.details).toEqual({ case_id: saved.case.id, case_name: saved.case.name });
    // Still one expectation.
    expect(await expectationsOf(saved.case.id)).toHaveLength(1);
    // The dialog preview reports the case instead of offering a second save.
    const preview = EvalCaseTarget.parse(
      (await app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case` })).json(),
    );
    expect(preview.already_in).toEqual({ case_id: saved.case.id, case_name: saved.case.name });
  });

  it('AC-7: a concurrent double save stores one expectation and answers 201 + 409', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const finding = await newFinding(pr.id, agent.id);

    const [r1, r2] = await Promise.all([save(finding.id), save(finding.id)]);
    const codes = [r1.statusCode, r2.statusCode].sort();
    // Exactly one save wins.
    expect(codes, `${r1.body} | ${r2.body}`).toEqual([201, 409]);
    const loser = r1.statusCode === 409 ? r1 : r2;
    const rows = await casesOf(agent.id);
    // One case and one expectation; the 409 names that case.
    expect(rows).toHaveLength(1);
    expect(await expectationsOf(rows[0]!.id)).toHaveLength(1);
    expect(loser.json().error.details.case_name).toBe(rows[0]!.name);
    // The dataset version was raised once.
    expect(await version(agent.id)).toBe(1);
  });

  // ---------------------------------------------------------------- AC-8 / AC-8a

  it.each([
    ['file not in diff', { file: 'src/missing.ts' }, /not in the case's diff/],
    ['path traversal', { file: '../../etc/passwd', start_line: 1, end_line: 1 }, /not in the case's diff/],
    ['range outside every hunk', { start_line: 40, end_line: 42 }, /outside every hunk/],
  ])('AC-8: %s → 422 with the reason and nothing stored', async (_label, over, reason) => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const finding = await newFinding(pr.id, agent.id);

    const res = await save(finding.id, body(over));
    // Rejected with the reason as the message.
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json().error.message).toMatch(reason);
    expect(res.json().error.details.reason).toMatch(reason);
    // No case was created.
    expect(await casesOf(agent.id)).toHaveLength(0);
  });

  it('AC-8: start_line > end_line → 422 and nothing stored', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const finding = await newFinding(pr.id, agent.id);

    const res = await save(finding.id, body({ start_line: 12, end_line: 11 }));
    // The body schema refuses an inverted range.
    expect(res.statusCode, res.body).toBe(422);
    expect(JSON.stringify(res.json().error.details)).toContain('start_line must be ≤ end_line');
    expect(await casesOf(agent.id)).toHaveLength(0);
  });

  it('AC-8: a secret_leak with lines outside the hunks is accepted', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const finding = await newFinding(pr.id, agent.id, { kind: 'secret_leak', start: 90, end: 92 });

    const res = await save(finding.id, body({ start_line: 90, end_line: 92 }));
    // Full-file kinds only need their file in the diff (R24).
    expect(res.statusCode, res.body).toBe(201);
    expect(EvalCaseSaveResult.parse(res.json()).case.expectations[0]!.finding_kind).toBe('secret_leak');
  });

  it('AC-8: an edit is re-checked against the case diff', async () => {
    const { saved } = await savedCase();
    const res = await app.inject({
      method: 'PATCH',
      url: `/eval-expectations/${saved.expectation_id}`,
      payload: { start_line: 50, end_line: 51 },
    });
    // The merged range lies outside every hunk → 422, row unchanged.
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json().error.message).toMatch(/outside every hunk/);
    const [exp] = await expectationsOf(saved.case.id);
    expect(exp!.startLine).toBe(11);
    // An inverted merged range is rejected too.
    const inverted = await app.inject({
      method: 'PATCH',
      url: `/eval-expectations/${saved.expectation_id}`,
      payload: { start_line: 12 },
    });
    expect(inverted.statusCode, inverted.body).toBe(422);
    expect(inverted.json().error.message).toMatch(/greater than end_line/);
  });

  it('AC-8a: a diff over the 256 KB cap → 413 with the cap and nothing stored', async () => {
    const agent = await newAgent();
    const big = ['@@ -1,1 +1,6000 @@', ...Array.from({ length: 6000 }, (_, i) => `+const line${i} = "${'x'.repeat(40)}";`)].join(
      '\n',
    );
    const { pr } = await newPull({ patches: { 'src/big.ts': big } });
    const finding = await newFinding(pr.id, agent.id, { file: 'src/big.ts', start: 1, end: 1 });

    const res = await save(finding.id, body({ file: 'src/big.ts', start_line: 1, end_line: 1 }));
    // Payload too large, and the message states the cap.
    expect(res.statusCode, res.body).toBe(413);
    expect(res.json().error.code).toBe('payload_too_large');
    expect(res.json().error.message).toContain('262144');
    // Nothing stored.
    expect(await casesOf(agent.id)).toHaveLength(0);
  });

  it('only an accepted or dismissed finding of an agent review can become a case', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const open = await newFinding(pr.id, agent.id, { state: 'open' });
    const agentless = await newFinding(pr.id, null);

    // An open finding is refused (AC-1 guard on the server).
    expect((await save(open.id)).statusCode).toBe(422);
    // A finding of a review without an agent is refused.
    expect((await save(agentless.id)).statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: `/findings/${agentless.id}/eval-case` })).statusCode).toBe(422);
  });

  // ---------------------------------------------------------------- AC-10 / AC-11 / AC-12

  it('AC-10: a case reads with its diff and expectations; edits and deletes apply', async () => {
    const { saved, finding, agent } = await savedCase();

    const get = await app.inject({ method: 'GET', url: `/eval-cases/${saved.case.id}` });
    // The case detail carries the diff text and every expectation with its source finding.
    expect(get.statusCode, get.body).toBe(200);
    const detail = EvalCaseDetail.parse(get.json());
    expect(detail.diff).toContain('stripeKey');
    expect(detail.expectations).toEqual([
      expect.objectContaining({
        kind: 'must_find',
        file: 'src/config.ts',
        start_line: 11,
        end_line: 11,
        title: 'Hard-coded Stripe key',
        status: 'confirmed',
        source: 'finding',
        source_finding_id: finding.id,
      }),
    ]);

    // Edit kind, lines and title of the expectation.
    const patch = await app.inject({
      method: 'PATCH',
      url: `/eval-expectations/${saved.expectation_id}`,
      payload: { kind: 'must_not_flag', start_line: 10, end_line: 12, title: 'Edited' },
    });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json()).toMatchObject({ kind: 'must_not_flag', start_line: 10, end_line: 12, title: 'Edited' });

    // Rename the case.
    const rename = await app.inject({ method: 'PATCH', url: `/eval-cases/${saved.case.id}`, payload: { name: '  Renamed  ' } });
    expect(rename.statusCode, rename.body).toBe(200);
    expect(EvalCaseDetail.parse(rename.json()).name).toBe('Renamed');

    // Delete the expectation, then the case.
    const delExp = await app.inject({ method: 'DELETE', url: `/eval-expectations/${saved.expectation_id}` });
    expect(delExp.statusCode).toBe(204);
    expect(await expectationsOf(saved.case.id)).toHaveLength(0);
    const delCase = await app.inject({ method: 'DELETE', url: `/eval-cases/${saved.case.id}` });
    expect(delCase.statusCode).toBe(204);
    expect(await casesOf(agent.id)).toHaveLength(0);
    // A deleted case is a 404.
    expect((await app.inject({ method: 'GET', url: `/eval-cases/${saved.case.id}` })).statusCode).toBe(404);
  });

  it('AC-11: every create, edit, confirm and delete raises the dataset version by one', async () => {
    const agent = await newAgent();
    const { pr } = await newPull();
    const f1 = await newFinding(pr.id, agent.id);
    const f2 = await newFinding(pr.id, agent.id, { state: 'dismissed', file: 'src/db.ts', start: 2, end: 2 });
    // A fresh agent has version 0.
    expect(await version(agent.id)).toBe(0);

    const s1 = EvalCaseSaveResult.parse((await save(f1.id)).json());
    // Create case + expectation → 1.
    expect(await version(agent.id)).toBe(1);
    const s2 = EvalCaseSaveResult.parse(
      (await save(f2.id, body({ kind: 'must_not_flag', file: 'src/db.ts', start_line: 2, end_line: 2 }))).json(),
    );
    // Add an expectation → 2.
    expect(await version(agent.id)).toBe(2);
    await app.inject({ method: 'PATCH', url: `/eval-expectations/${s1.expectation_id}`, payload: { title: 'T' } });
    // Edit an expectation → 3.
    expect(await version(agent.id)).toBe(3);
    await app.inject({ method: 'POST', url: `/eval-expectations/${s2.expectation_id}/confirm` });
    // Confirm a draft → 4.
    expect(await version(agent.id)).toBe(4);
    await app.inject({ method: 'PATCH', url: `/eval-cases/${s1.case.id}`, payload: { name: 'Renamed case' } });
    // Rename the case → 5.
    expect(await version(agent.id)).toBe(5);
    await app.inject({ method: 'DELETE', url: `/eval-expectations/${s2.expectation_id}` });
    // Delete an expectation → 6.
    expect(await version(agent.id)).toBe(6);
    await app.inject({ method: 'DELETE', url: `/eval-cases/${s1.case.id}` });
    // Delete the case → 7.
    expect(await version(agent.id)).toBe(7);
  });

  it('AC-12: a duplicate case name is 409 and an empty one 422', async () => {
    const agent = await newAgent();
    const { pr: pr1 } = await newPull();
    const { pr: pr2 } = await newPull();
    const a = EvalCaseSaveResult.parse((await save((await newFinding(pr1.id, agent.id)).id, body({ case_name: 'Case A' }))).json());
    const b = EvalCaseSaveResult.parse((await save((await newFinding(pr2.id, agent.id)).id)).json());
    // The case name from the dialog is used for a new case.
    expect(a.case.name).toBe('Case A');

    const dup = await app.inject({ method: 'PATCH', url: `/eval-cases/${b.case.id}`, payload: { name: 'Case A' } });
    // Another case of the agent already has the name.
    expect(dup.statusCode, dup.body).toBe(409);
    const empty = await app.inject({ method: 'PATCH', url: `/eval-cases/${b.case.id}`, payload: { name: '   ' } });
    // An empty (whitespace-only) name is refused.
    expect(empty.statusCode, empty.body).toBe(422);
    // A new case cannot take a used name either.
    const { pr: pr3 } = await newPull();
    const third = await save((await newFinding(pr3.id, agent.id)).id, body({ case_name: 'Case A' }));
    expect(third.statusCode, third.body).toBe(409);
    expect(await casesOf(agent.id)).toHaveLength(2);
  });

  // ---------------------------------------------------------------- NFR-5, EC-7, EC-8

  it("NFR-5: another workspace's finding, case, expectation or agent is a 404", async () => {
    const otherAgent = await newAgent(otherWorkspaceId);
    const { pr } = await newPull({ ws: otherWorkspaceId });
    const finding = await newFinding(pr.id, otherAgent.id, { ws: otherWorkspaceId });
    const [c] = await db()
      .insert(t.evalCases)
      .values({
        workspaceId: otherWorkspaceId,
        ownerKind: 'agent',
        ownerId: otherAgent.id,
        agentId: otherAgent.id,
        name: 'foreign',
        inputDiff: '',
      })
      .returning();
    const [e] = await db()
      .insert(t.evalExpectations)
      .values({ caseId: c!.id, kind: 'must_find', status: 'draft', file: 'a', startLine: 1, endLine: 1, title: 't', source: 'seed' })
      .returning();

    const calls = [
      app.inject({ method: 'GET', url: `/findings/${finding.id}/eval-case` }),
      save(finding.id),
      app.inject({ method: 'GET', url: `/agents/${otherAgent.id}/eval-cases` }),
      app.inject({ method: 'GET', url: `/eval-cases/${c!.id}` }),
      app.inject({ method: 'PATCH', url: `/eval-cases/${c!.id}`, payload: { name: 'x' } }),
      app.inject({ method: 'DELETE', url: `/eval-cases/${c!.id}` }),
      app.inject({ method: 'PATCH', url: `/eval-expectations/${e!.id}`, payload: { title: 'x' } }),
      app.inject({ method: 'POST', url: `/eval-expectations/${e!.id}/confirm` }),
      app.inject({ method: 'DELETE', url: `/eval-expectations/${e!.id}` }),
    ];
    const codes = (await Promise.all(calls)).map((r) => r.statusCode);
    // Every route treats the foreign row as missing.
    expect(codes).toEqual(Array(calls.length).fill(404));
    // Nothing of the other workspace changed.
    const [still] = await db().select().from(t.evalExpectations).where(eq(t.evalExpectations.id, e!.id));
    expect(still).toMatchObject({ status: 'draft', title: 't' });
  });

  it('EC-7: with the PR and its finding deleted, the case still reads and shows the source as gone', async () => {
    const { saved, pr } = await savedCase();
    await db().delete(t.pullRequests).where(eq(t.pullRequests.id, pr.id));

    const res = await app.inject({ method: 'GET', url: `/eval-cases/${saved.case.id}` });
    // The case keeps its diff, description and expectations.
    expect(res.statusCode, res.body).toBe(200);
    const detail = EvalCaseDetail.parse(res.json());
    expect(detail.diff).toContain('stripeKey');
    expect(detail.pr_description).toBe('Adds a Stripe key to config.');
    // The PR link is gone but its number stays; the finding link is null ("deleted").
    expect(detail.source_pr).toEqual({ id: null, number: pr.number, repo_full_name: saved.case.source_pr!.repo_full_name });
    expect(detail.expectations[0]).toMatchObject({ source: 'finding', source_finding_id: null });
  });

  it('EC-8: deleting the agent deletes its cases', async () => {
    const { agent, saved } = await savedCase();
    await db().delete(t.agents).where(and(eq(t.agents.id, agent.id), eq(t.agents.workspaceId, workspaceId)));

    // The case and its expectations are gone with the agent.
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.id, saved.case.id))).toHaveLength(0);
    expect(await expectationsOf(saved.case.id)).toHaveLength(0);
  });
});
