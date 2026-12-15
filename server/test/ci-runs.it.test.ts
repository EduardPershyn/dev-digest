import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { strToU8, zipSync } from 'fflate';
import {
  AgentCi,
  CiRunList,
  type AuthProvider,
  type CiResultArtifact,
  type RepoRef,
  type WorkflowArtifactMeta,
  type WorkflowRunMeta,
} from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, type MockGitHubOptions } from '../src/adapters/mocks.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[ci-runs] Docker not available — skipping integration tests.');
}

/**
 * SPEC-04 — CI run ingest on refresh against a real Postgres: `GET /ci/runs` and
 * `GET /agents/:id/ci` (AC-26 – AC-32, EC-11, EC-14, RV-7, NFR-2). GitHub is `MockGitHubClient`
 * serving workflow runs and real fflate-zipped `devdigest-result` artifacts. Every test runs in
 * its own workspace (an injected AuthProvider), so refreshes never see another test's rows.
 */

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const ARTIFACT: CiResultArtifact = {
  findings_count: 3,
  critical: 1,
  warning: 1,
  suggestion: 1,
  cost_usd: 0.0123,
  duration_ms: 42_000,
  agent: 'Security Reviewer',
  version: '1',
  pr_number: 7,
};

/** A completed run of devdigest-review.yml that started `minute` minutes past 10:00. */
function run(id: number, conclusion: string | null, minute: number, prNumber: number | null = 7): WorkflowRunMeta {
  const start = new Date(Date.UTC(2026, 11, 15, 10, minute, 0));
  return {
    id,
    conclusion,
    html_url: `https://github.com/acme/app/actions/runs/${id}`,
    run_started_at: start.toISOString(),
    updated_at: new Date(start.getTime() + 90_000).toISOString(),
    pull_requests: prNumber === null ? [] : [{ number: prNumber }],
  };
}

function zipOf(text: string): Uint8Array {
  return zipSync({ 'devdigest-result.json': strToU8(text) });
}

/** One artifact for `runId` (id = runId * 10), with its zip registered in `zips`. */
function artifactFor(
  runId: number,
  zips: Record<number, Uint8Array>,
  content: CiResultArtifact | string,
  meta: Partial<WorkflowArtifactMeta> = {},
): WorkflowArtifactMeta {
  const zip = zipOf(typeof content === 'string' ? content : JSON.stringify(content));
  const id = runId * 10;
  zips[id] = zip;
  return { id, run_id: runId, size_in_bytes: zip.length, expired: false, ...meta };
}

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

/** Serves different runs/artifacts per repository name; records every Actions call. */
class PerRepoGitHub extends MockGitHubClient {
  constructor(private byRepo: Record<string, MockGitHubOptions>) {
    super();
  }
  private repoOpts(repo: RepoRef): MockGitHubOptions {
    return this.byRepo[repo.name] ?? {};
  }
  override async listWorkflowRuns(repo: RepoRef, file: string, opts: { status: 'completed'; perPage: number }) {
    this.actionsCalls.push({ method: 'listWorkflowRuns', arg: `${repo.name}:${file}` });
    const runs = this.repoOpts(repo).workflowRuns ?? [];
    if (runs instanceof Error) throw runs;
    return runs.slice(0, opts.perPage);
  }
  override async listArtifacts(repo: RepoRef, name: string) {
    this.actionsCalls.push({ method: 'listArtifacts', arg: `${repo.name}:${name}` });
    return this.repoOpts(repo).artifacts ?? [];
  }
  override async downloadArtifact(repo: RepoRef, id: number) {
    this.actionsCalls.push({ method: 'downloadArtifact', arg: id });
    const zip = this.repoOpts(repo).artifactZips?.[id];
    if (!zip) throw httpError(404, 'not found');
    return zip;
  }
}

const count = (gh: MockGitHubClient, method: string) => gh.actionsCalls.filter((c) => c.method === method).length;

d('SPEC-04 CI run ingest (Testcontainers pg)', () => {
  let pg: PgFixture;
  let userId: string;
  let seq = 0;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [u] = await pg.handle.db.select().from(t.users);
    userId = u!.id;
  });
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  /** A fresh workspace and an app scoped to it, with the given GitHub fake (null = no token). */
  async function setup(github: MockGitHubClient | null) {
    const [ws] = await db().insert(t.workspaces).values({ name: `ci-runs-${++seq}` }).returning();
    const auth: AuthProvider = {
      currentUser: async () => ({ id: userId, email: 'system@devdigest.local', name: 'System' }),
      currentWorkspace: async () => ({ id: ws!.id, name: ws!.name }),
    };
    const app = await buildTestApp({
      config: config(),
      db: db(),
      overrides: { auth, ...(github ? { github } : {}) },
    });
    apps.push(app);
    return { app, workspaceId: ws!.id };
  }

  async function newAgent(workspaceId: string, name = 'Security Reviewer') {
    const [agent] = await db()
      .insert(t.agents)
      .values({ workspaceId, name, provider: 'openrouter', model: 'anthropic/claude-sonnet-4', systemPrompt: 'Review.', ciFailOn: 'warning' })
      .returning();
    return agent!;
  }

  async function install(agentId: string, repo = 'acme/app', updatedAt = new Date('2026-12-15T09:00:00Z')) {
    const [row] = await db()
      .insert(t.ciInstallations)
      .values({ agentId, repo, targetType: 'gha', installedAt: updatedAt, updatedAt })
      .returning();
    return row!;
  }

  async function getRuns(app: FastifyInstance, query = '') {
    const res = await app.inject({ method: 'GET', url: `/ci/runs${query}` });
    expect(res.statusCode).toBe(200);
    return CiRunList.parse(res.json());
  }

  async function getAgentCi(app: FastifyInstance, agentId: string) {
    const res = await app.inject({ method: 'GET', url: `/agents/${agentId}/ci` });
    expect(res.statusCode).toBe(200);
    return AgentCi.parse(res.json());
  }

  async function ciRows(workspaceId: string) {
    return db().select().from(t.ciRuns).where(eq(t.ciRuns.workspaceId, workspaceId));
  }

  async function ciAgentRuns(workspaceId: string) {
    return db()
      .select()
      .from(t.agentRuns)
      .where(and(eq(t.agentRuns.workspaceId, workspaceId), eq(t.agentRuns.source, 'ci')));
  }

  // ---------------------------------------------------------------- AC-26

  it('AC-26: GET /ci/runs lists the workspace runs newest first with every column', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(103, 'success', 30), run(102, 'failure', 20), run(101, 'failure', 10, null)],
      artifacts: [artifactFor(103, zips, ARTIFACT), artifactFor(102, zips, { ...ARTIFACT, findings_count: 1 })],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    const inst = await install(agent.id);

    const list = await getRuns(app);
    // Newest first by start time.
    expect(list.runs.map((r) => r.github_run_id)).toEqual([103, 102, 101]);
    // The newest run carries repo, PR, agent, status text, counts, cost, duration and the link.
    expect(list.runs[0]).toEqual({
      id: expect.any(String),
      github_run_id: 103,
      ci_installation_id: inst.id,
      agent_id: agent.id,
      agent_name: 'Security Reviewer',
      repo: 'acme/app',
      pr_number: 7,
      pr_id: null,
      status: 'succeeded',
      reason: null,
      findings_count: 3,
      blockers: 2,
      cost_usd: 0.0123,
      duration_ms: 42_000,
      github_url: 'https://github.com/acme/app/actions/runs/103',
      artifact_agent: 'Security Reviewer',
      agent_mismatch: false,
      ran_at: '2026-12-15T10:30:00.000Z',
    });
    // A run with no result has no counts or cost; its duration comes from the run timing.
    expect(list.runs[2]).toMatchObject({ pr_number: null, findings_count: null, cost_usd: null, duration_ms: 90_000 });
    // GitHub was readable.
    expect(list.degraded).toBeNull();
    // `limit` bounds the list; above 100 is rejected.
    expect((await getRuns(app, '?limit=2')).runs).toHaveLength(2);
    expect((await app.inject({ method: 'GET', url: '/ci/runs?limit=101' })).statusCode).toBe(422);
  });

  it('AC-26: with no installation the list is empty and GitHub is never called', async () => {
    const gh = new MockGitHubClient({ workflowRuns: [run(1, 'success', 1)] });
    const { app } = await setup(gh);
    const list = await getRuns(app);
    // Nothing to ingest: an empty list, no banner.
    expect(list).toEqual({ runs: [], degraded: null });
    // No installation means no GitHub call at all.
    expect(gh.actionsCalls).toEqual([]);
  });

  // ---------------------------------------------------------------- AC-27, EC-10

  it('AC-27: each new run writes one ci_runs row and one agent_runs row with source=ci; pr_id only for an imported PR', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(202, 'success', 20, 8), run(201, 'failure', 10, 7)],
      artifacts: [artifactFor(202, zips, { ...ARTIFACT, pr_number: 8 }), artifactFor(201, zips, ARTIFACT)],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    await install(agent.id);
    const [repo] = await db()
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'app', fullName: 'acme/app' })
      .returning();
    const [pr] = await db()
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 7,
        title: 'Imported',
        author: 'dev',
        branch: 'feat/x',
        base: 'main',
        headSha: 'abc123',
        status: 'needs_review',
      })
      .returning();

    await getRuns(app);

    const rows = await ciRows(workspaceId);
    const agentRuns = await ciAgentRuns(workspaceId);
    // One ci_runs row and one agent_runs row per GitHub run.
    expect(rows).toHaveLength(2);
    expect(agentRuns).toHaveLength(2);
    // Each ci_runs row links its agent_runs row.
    expect(new Set(rows.map((r) => r.agentRunId))).toEqual(new Set(agentRuns.map((r) => r.id)));
    const byPr = (n: number) => agentRuns.find((r) => r.id === rows.find((c) => c.prNumber === n)!.agentRunId)!;
    // PR #7 is imported, so its agent run carries pr_id; PR #8 is not (EC-10).
    expect(byPr(7).prId).toBe(pr!.id);
    expect(byPr(8).prId).toBeNull();
    // The agent run records the installation's agent, status, counts, blockers, cost and duration.
    expect(byPr(7)).toMatchObject({
      agentId: agent.id,
      source: 'ci',
      status: 'done',
      error: 'gate triggered',
      findingsCount: 3,
      blockers: 2,
      costUsd: 0.0123,
      durationMs: 42_000,
      ranAt: new Date('2026-12-15T10:10:00Z'),
    });
    // ci_runs keeps the GitHub id, repo, source and attribution.
    expect(rows.find((r) => r.prNumber === 7)).toMatchObject({
      githubRunId: 201,
      repo: 'acme/app',
      agentId: agent.id,
      status: 'failed',
      source: 'gha',
    });
    // The API shows pr_id for the imported PR only.
    const list = await getRuns(app);
    expect(list.runs.map((r) => [r.pr_number, r.pr_id])).toEqual([
      [8, null],
      [7, pr!.id],
    ]);
  });

  // ---------------------------------------------------------------- AC-28, EC-14

  it('AC-28: two refreshes in a row store each run once', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(302, 'success', 20), run(301, 'success', 10)],
      artifacts: [artifactFor(302, zips, ARTIFACT), artifactFor(301, zips, ARTIFACT)],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    await install((await newAgent(workspaceId)).id);
    await getRuns(app);
    await getRuns(app);
    // One row per GitHub run, however often the page is refreshed.
    expect((await ciRows(workspaceId)).map((r) => r.githubRunId).sort()).toEqual([301, 302]);
    expect(await ciAgentRuns(workspaceId)).toHaveLength(2);
  });

  it('EC-14: two concurrent refreshes still store each run once', async () => {
    const zips: Record<number, Uint8Array> = {};
    const runs = [run(403, 'success', 30), run(402, 'failure', 20), run(401, 'failure', 10)];
    const gh = new MockGitHubClient({
      workflowRuns: runs,
      artifacts: [artifactFor(403, zips, ARTIFACT), artifactFor(402, zips, ARTIFACT)],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    await install(agent.id);
    const [a, b] = await Promise.all([getRuns(app), getAgentCi(app, agent.id)]);
    // Both responses succeed without a banner.
    expect(a.degraded).toBeNull();
    expect(b.degraded).toBeNull();
    // The unique (workspace, github run id) key keeps one row per run, and one agent run each.
    expect((await ciRows(workspaceId)).map((r) => r.githubRunId).sort()).toEqual([401, 402, 403]);
    expect(await ciAgentRuns(workspaceId)).toHaveLength(3);
  });

  // ---------------------------------------------------------------- AC-29

  it('AC-29: status comes from the conclusion and the artifact', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [
        run(505, 'success', 50),
        run(504, 'failure', 40),
        run(503, 'failure', 30),
        run(502, 'success', 20),
        run(501, 'success', 10),
        run(500, null, 5),
      ],
      artifacts: [
        artifactFor(505, zips, { ...ARTIFACT, findings_count: 0, critical: 0, warning: 0, suggestion: 0 }),
        artifactFor(504, zips, ARTIFACT),
        artifactFor(502, zips, ARTIFACT, { expired: true }),
        artifactFor(501, zips, ARTIFACT),
      ],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    await install((await newAgent(workspaceId)).id);
    const list = await getRuns(app);
    const byId = Object.fromEntries(list.runs.map((r) => [r.github_run_id, [r.status, r.reason]]));
    // success + artifact → succeeded / no_findings; failure + artifact → failed (gate);
    // failure without artifact → runner error; expired artifact → its own reason.
    expect(byId).toEqual({
      505: ['no_findings', null],
      504: ['failed', 'gate triggered'],
      503: ['failed', 'runner error, no result'],
      502: ['failed', 'result artifact expired'],
      501: ['succeeded', null],
    });
    // A run still in progress is not stored (the mock serves only completed runs, as GitHub does).
    expect(byId[500]).toBeUndefined();
    // The expired artifact is never downloaded.
    expect(gh.actionsCalls.filter((c) => c.method === 'downloadArtifact').map((c) => c.arg).sort()).toEqual([
      5010, 5040, 5050,
    ]);
  });

  // ---------------------------------------------------------------- AC-30

  it('AC-30: an oversized or malformed artifact fails its run as invalid and ingest goes on', async () => {
    const zips: Record<number, Uint8Array> = {};
    const big = { ...ARTIFACT, agent: 'x'.repeat(70 * 1024) };
    const gh = new MockGitHubClient({
      workflowRuns: [run(604, 'success', 40), run(603, 'success', 30), run(602, 'success', 20), run(601, 'success', 10)],
      artifacts: [
        artifactFor(604, zips, ARTIFACT),
        artifactFor(603, zips, big),
        artifactFor(602, zips, '{"findings_count": 3,'),
        artifactFor(601, zips, ARTIFACT, { size_in_bytes: 2 * 1024 * 1024 }),
      ],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    await install((await newAgent(workspaceId)).id);
    const list = await getRuns(app);
    const byId = Object.fromEntries(list.runs.map((r) => [r.github_run_id, r]));
    // A 2 MB artifact is never downloaded.
    expect(gh.actionsCalls.some((c) => c.method === 'downloadArtifact' && c.arg === 6010)).toBe(false);
    for (const id of [603, 602, 601]) {
      // A 70 KB entry, malformed JSON and an oversized ZIP all fail as an invalid result with no counts.
      expect(byId[id]).toMatchObject({ status: 'failed', reason: 'invalid result artifact', findings_count: null, cost_usd: null });
    }
    // The valid run next to them is still ingested.
    expect(byId[604]).toMatchObject({ status: 'succeeded', findings_count: 3 });
    expect(list.degraded).toBeNull();
  });

  // ---------------------------------------------------------------- AC-31

  it('AC-31: an artifact naming another agent stays attributed to the installation agent and shows the mismatch', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(701, 'success', 10)],
      artifacts: [artifactFor(701, zips, { ...ARTIFACT, agent: 'Someone Else' })],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    await install(agent.id);
    const [r] = (await getRuns(app)).runs;
    // Attribution follows the installation, never the artifact.
    expect(r).toMatchObject({ agent_id: agent.id, agent_name: 'Security Reviewer' });
    // The artifact's claim is kept and flagged.
    expect(r).toMatchObject({ artifact_agent: 'Someone Else', agent_mismatch: true });
  });

  // ---------------------------------------------------------------- AC-32

  it('AC-32: with the token missing the stored runs are shown with a degraded banner', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(801, 'success', 10)],
      artifacts: [artifactFor(801, zips, ARTIFACT)],
      artifactZips: zips,
    });
    const first = await setup(gh);
    const agent = await newAgent(first.workspaceId);
    await install(agent.id);
    await getRuns(first.app);

    // Same workspace, but an app with no GitHub token.
    const auth: AuthProvider = {
      currentUser: async () => ({ id: userId, email: 'system@devdigest.local', name: 'System' }),
      currentWorkspace: async () => ({ id: first.workspaceId, name: 'ws' }),
    };
    const noToken = await buildTestApp({ config: config(), db: db(), overrides: { auth } });
    apps.push(noToken);
    const list = await getRuns(noToken);
    // The stored run is still listed.
    expect(list.runs.map((r) => r.github_run_id)).toEqual([801]);
    // The banner says why GitHub could not be read.
    expect(list.degraded).toContain('token is not configured');
    // The agent's CI tab shows the same.
    const ci = await getAgentCi(noToken, agent.id);
    expect(ci.runs).toHaveLength(1);
    expect(ci.degraded).toContain('token is not configured');
  });

  it('AC-32: a 403 on one installation degrades the list while the other installation is still ingested', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new PerRepoGitHub({
      locked: { workflowRuns: httpError(403, 'API rate limit exceeded') },
      open: { workflowRuns: [run(901, 'success', 10)], artifacts: [artifactFor(901, zips, ARTIFACT)], artifactZips: zips },
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    await install(agent.id, 'acme/locked', new Date('2026-12-15T09:00:00Z'));
    await install(agent.id, 'acme/open', new Date('2026-12-15T09:05:00Z'));
    const list = await getRuns(app);
    // The readable repository's run is ingested and shown.
    expect(list.runs.map((r) => [r.repo, r.github_run_id])).toEqual([['acme/open', 901]]);
    // The banner holds the failing repository's reason.
    expect(list.degraded).toBe('GitHub could not be read for acme/locked (403): API rate limit exceeded');
  });

  it('AC-32: a workflow not merged yet (404) is zero runs, not a degraded state', async () => {
    const gh = new MockGitHubClient({ workflowRuns: httpError(404, 'Not Found') });
    const { app, workspaceId } = await setup(gh);
    await install((await newAgent(workspaceId)).id);
    // Before the PR is merged GitHub has no such workflow; that is not an error.
    expect(await getRuns(app)).toEqual({ runs: [], degraded: null });
  });

  // ---------------------------------------------------------------- EC-11

  it('EC-11: deleting the agent keeps its runs, shown with no agent name', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(1001, 'success', 10)],
      artifacts: [artifactFor(1001, zips, ARTIFACT)],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    await install(agent.id);
    await getRuns(app);
    await db().delete(t.agents).where(eq(t.agents.id, agent.id));
    const list = await getRuns(app);
    // The run outlives its agent and installation, reading as "deleted agent" (null name).
    expect(list.runs).toHaveLength(1);
    expect(list.runs[0]).toMatchObject({ github_run_id: 1001, agent_id: null, agent_name: null, ci_installation_id: null });
    // Its agent_runs row is kept with agent_id null.
    expect((await ciAgentRuns(workspaceId)).map((r) => r.agentId)).toEqual([null]);
  });

  // ---------------------------------------------------------------- RV-7, AC-22

  it('RV-7: a superseded installation is not ingested; the newer export on the repo gets the runs', async () => {
    const zips: Record<number, Uint8Array> = {};
    const gh = new MockGitHubClient({
      workflowRuns: [run(1101, 'success', 10)],
      artifacts: [artifactFor(1101, zips, ARTIFACT)],
      artifactZips: zips,
    });
    const { app, workspaceId } = await setup(gh);
    const older = await newAgent(workspaceId, 'Older Agent');
    const newer = await newAgent(workspaceId, 'Security Reviewer');
    await install(older.id, 'acme/app', new Date('2026-12-15T08:00:00Z'));
    const active = await install(newer.id, 'acme/app', new Date('2026-12-15T09:00:00Z'));

    const olderCi = await getAgentCi(app, older.id);
    // Refreshing the replaced agent's tab makes no GitHub call: its installation is not ingested.
    expect(gh.actionsCalls).toEqual([]);
    // Its installation is listed as superseded and does not count as active.
    expect(olderCi.installations.map((i) => [i.repo, i.superseded])).toEqual([['acme/app', true]]);
    expect(olderCi.active_repos).toBe(0);

    const newerCi = await getAgentCi(app, newer.id);
    // The run goes to the newest export on the repository.
    expect(newerCi.runs.map((r) => [r.github_run_id, r.ci_installation_id, r.agent_name])).toEqual([
      [1101, active.id, 'Security Reviewer'],
    ]);
    // AC-22: one active repo, with the latest run's status and time.
    expect(newerCi.active_repos).toBe(1);
    expect(newerCi.installations).toEqual([
      expect.objectContaining({
        id: active.id,
        repo: 'acme/app',
        target_type: 'gha',
        superseded: false,
        latest_run: { status: 'succeeded', ran_at: '2026-12-15T10:10:00.000Z' },
      }),
    ]);
  });

  it('AC-22: another workspace’s agent reads as 404 on the CI tab', async () => {
    const { app } = await setup(new MockGitHubClient());
    const [other] = await db().insert(t.workspaces).values({ name: `other-${++seq}` }).returning();
    const theirs = await newAgent(other!.id);
    // The CI tab is workspace-scoped.
    expect((await app.inject({ method: 'GET', url: `/agents/${theirs.id}/ci` })).statusCode).toBe(404);
  });

  // ---------------------------------------------------------------- NFR-2

  it('NFR-2: a refresh makes 2 list calls per installation plus 1 download per new run, and none of them when nothing is new', async () => {
    const zipsA: Record<number, Uint8Array> = {};
    const zipsB: Record<number, Uint8Array> = {};
    const runsA = [run(1203, 'success', 30), run(1202, 'success', 20), run(1201, 'failure', 10)];
    const gh = new PerRepoGitHub({
      a: { workflowRuns: runsA, artifacts: [artifactFor(1203, zipsA, ARTIFACT), artifactFor(1202, zipsA, ARTIFACT)], artifactZips: zipsA },
      b: { workflowRuns: [run(1301, 'success', 15)], artifacts: [artifactFor(1301, zipsB, ARTIFACT)], artifactZips: zipsB },
    });
    const { app, workspaceId } = await setup(gh);
    const agent = await newAgent(workspaceId);
    await install(agent.id, 'acme/a');
    await install(agent.id, 'acme/b');

    await getRuns(app);
    // Two installations → 2 run lists + 2 artifact lists; 3 runs have artifacts → 3 downloads.
    expect([count(gh, 'listWorkflowRuns'), count(gh, 'listArtifacts'), count(gh, 'downloadArtifact')]).toEqual([2, 2, 3]);

    gh.actionsCalls = [];
    await getRuns(app);
    // Nothing new: only the run lists are read; no artifact list and no download.
    expect([count(gh, 'listWorkflowRuns'), count(gh, 'listArtifacts'), count(gh, 'downloadArtifact')]).toEqual([2, 0, 0]);

    gh.actionsCalls = [];
    runsA.unshift(run(1204, 'failure', 40));
    await getRuns(app);
    // One new run without an artifact: its installation lists artifacts once, nothing is downloaded.
    expect([count(gh, 'listWorkflowRuns'), count(gh, 'listArtifacts'), count(gh, 'downloadArtifact')]).toEqual([2, 1, 0]);
    expect(await ciRows(workspaceId)).toHaveLength(5);
  });

  it('NFR-2: at most 50 runs per installation are ingested in one refresh', async () => {
    const runs = Array.from({ length: 60 }, (_, i) => run(2000 + 60 - i, 'failure', 59 - i));
    const gh = new MockGitHubClient({ workflowRuns: runs });
    const { app, workspaceId } = await setup(gh);
    await install((await newAgent(workspaceId)).id);
    await getRuns(app);
    // One page of 50, the newest ones; the rest wait for a later refresh.
    const rows = await ciRows(workspaceId);
    expect(rows).toHaveLength(50);
    expect(Math.min(...rows.map((r) => r.githubRunId))).toBe(2011);
  });
});
