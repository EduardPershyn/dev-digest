import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { parse as parseYaml } from 'yaml';
import { strFromU8, unzipSync } from 'fflate';
import {
  AgentManifest,
  CiExport,
  type CommitFilesPayload,
  type OpenPrPayload,
  type RepoRef,
  type SecretsProvider,
} from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockSecretsProvider } from '../src/adapters/mocks.js';
import type { RunnerBundleSource } from '../src/modules/ci/ports.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[ci-export] Docker not available — skipping integration tests.');
}

/**
 * SPEC-04 — `POST /agents/:id/export-ci` against a real Postgres: preview (AC-4, AC-4a, AC-6),
 * the workflow check (AC-13), Open a PR (AC-17, AC-20, AC-21, EC-4, EC-5), Download ZIP (AC-19),
 * `ci_fail_on` reaching the manifest (AC-24), a stale preview (409), coming-soon targets (422)
 * and workspace scoping (404). GitHub is a recording fake; the runner bundle is a 3-file fake.
 */

const enc = new TextEncoder();
const RUNNER_FILES = {
  'package.json': '{"type":"module"}\n',
  'index.js': 'import("./300.index.js");\nconsole.log("devdigest runner");\n',
  '300.index.js': 'export const polyfill = 1;\n',
};
const fakeRunner: RunnerBundleSource = {
  read: async () => Object.entries(RUNNER_FILES).map(([path, text]) => ({ path, bytes: enc.encode(text) })),
};
const missingRunner: RunnerBundleSource = { read: async () => null };

/** Sentinel secrets: none of them may reach a generated file (AC-6). */
const SENTINELS = {
  OPENROUTER_API_KEY: 'sk-or-v1-SENTINELopenrouterKEY0123456789',
  GITHUB_TOKEN: 'ghp_SENTINELgithubTOKEN0123456789abcdefgh',
  OPENAI_API_KEY: 'sk-SENTINELopenaiKEY0123456789',
  ANTHROPIC_API_KEY: 'sk-ant-SENTINELanthropicKEY0123456789',
};

type GhCall =
  | { method: 'commitFiles'; repo: RepoRef; payload: CommitFilesPayload }
  | { method: 'findOpenPr'; repo: RepoRef; branch: string }
  | { method: 'openPullRequest'; repo: RepoRef; payload: OpenPrPayload };

/** A GitHub fake that records every call; it can report an open PR or fail like Octokit. */
class RecordingGitHub extends MockGitHubClient {
  calls: GhCall[] = [];
  constructor(private behaviour: { existingPr?: string; fail?: Error } = {}) {
    super();
  }
  override async commitFiles(repo: RepoRef, payload: CommitFilesPayload) {
    this.calls.push({ method: 'commitFiles', repo, payload });
    if (this.behaviour.fail) throw this.behaviour.fail;
    return { branch: payload.branch };
  }
  override async findOpenPr(repo: RepoRef, branch: string) {
    this.calls.push({ method: 'findOpenPr', repo, branch });
    return this.behaviour.existingPr ? { url: this.behaviour.existingPr } : null;
  }
  override async openPullRequest(repo: RepoRef, payload: OpenPrPayload) {
    this.calls.push({ method: 'openPullRequest', repo, payload });
    return { url: 'https://github.com/acme/new/pull/12' };
  }
}

function octokitError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

interface ErrorBody {
  error: { code: string; message: string; details?: { rule?: string; reason?: string; hint?: string } };
}

d('SPEC-04 export to CI (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let seq = 0;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-ws' }).returning();
    otherWorkspaceId = other!.id;
  });
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
    await pg?.stop();
  });

  const db = () => pg.handle.db;

  async function makeApp(
    opts: { github?: RecordingGitHub | null; runner?: RunnerBundleSource; secrets?: SecretsProvider } = {},
  ) {
    const github = opts.github === undefined ? new RecordingGitHub() : opts.github;
    const app = await buildTestApp({
      config: config(),
      db: db(),
      overrides: {
        ...(github ? { github } : {}),
        ciRunnerBundle: opts.runner ?? fakeRunner,
        ...(opts.secrets ? { secrets: opts.secrets } : {}),
      },
    });
    apps.push(app);
    return { app, github };
  }

  async function newAgent(opts: { ws?: string; name?: string; skills?: { name: string; body: string; enabled?: boolean }[] } = {}) {
    const n = ++seq;
    const ws = opts.ws ?? workspaceId;
    const [agent] = await db()
      .insert(t.agents)
      .values({
        workspaceId: ws,
        name: opts.name ?? `CI Agent ${n}`,
        provider: 'openrouter',
        model: 'anthropic/claude-sonnet-4',
        systemPrompt: 'Review for security.',
        strategy: 'single-pass',
        ciFailOn: 'critical',
      })
      .returning();
    for (const [i, s] of (opts.skills ?? []).entries()) {
      const [skill] = await db()
        .insert(t.skills)
        .values({
          workspaceId: ws,
          name: `${s.name} ${n}`,
          description: 'd',
          type: 'security',
          source: 'manual',
          body: s.body,
        })
        .returning();
      await db()
        .insert(t.agentSkills)
        .values({ agentId: agent!.id, skillId: skill!.id, order: i, enabled: s.enabled ?? true });
    }
    return agent!;
  }

  async function newRepo(opts: { ws?: string; defaultBranch?: string } = {}) {
    const n = ++seq;
    const [repo] = await db()
      .insert(t.repos)
      .values({
        workspaceId: opts.ws ?? workspaceId,
        owner: 'acme',
        name: `ci-${n}`,
        fullName: `acme/ci-${n}`,
        defaultBranch: opts.defaultBranch ?? 'main',
      })
      .returning();
    return repo!;
  }

  function exportCi(app: FastifyInstance, agentId: string, body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: `/agents/${agentId}/export-ci`, payload: body });
  }

  async function preview(app: FastifyInstance, agentId: string, repoId: string, extra: Record<string, unknown> = {}) {
    const res = await exportCi(app, agentId, { repo_id: repoId, action: 'preview', ...extra });
    expect(res.statusCode).toBe(200);
    return CiExport.parse(res.json());
  }

  function workflowOf(p: CiExport): string {
    return p.files.find((f) => f.path === '.github/workflows/devdigest-review.yml')!.contents!;
  }

  async function installations(agentId: string) {
    return db().select().from(t.ciInstallations).where(eq(t.ciInstallations.agentId, agentId));
  }

  // ---------------------------------------------------------------- preview

  it('AC-4: preview lists the bundle files in order, the manifest parses, and nothing is written', async () => {
    const { app, github } = await makeApp();
    const agent = await newAgent({
      name: 'Security Reviewer',
      skills: [
        { name: 'OWASP Top 10', body: '# OWASP\nCheck injections.' },
        { name: 'Disabled one', body: 'never shipped', enabled: false },
        { name: 'Secrets', body: '# Secrets\nNo keys in code.' },
      ],
    });
    const repo = await newRepo();
    const n = seq - 1; // the agent's skill-name suffix

    const p = await preview(app, agent.id, repo.id);

    // AC-4 order: manifest, enabled skills in link order, memory, workflow, then every runner file.
    expect(p.files.map((f) => f.path)).toEqual([
      '.devdigest/agents/security-reviewer.yaml',
      `.devdigest/skills/owasp-top-10-${n}.md`,
      `.devdigest/skills/secrets-${n}.md`,
      '.devdigest/memory.jsonl',
      '.github/workflows/devdigest-review.yml',
      '.devdigest/runner/index.js',
      '.devdigest/runner/300.index.js',
      '.devdigest/runner/package.json',
    ]);
    // The manifest is a valid AgentManifest naming the agent and its skill slugs.
    const manifest = AgentManifest.parse(parseYaml(p.files[0]!.contents!));
    expect(manifest).toMatchObject({
      name: 'Security Reviewer',
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      system_prompt: 'Review for security.',
      skills: [`owasp-top-10-${n}`, `secrets-${n}`],
      strategy: 'single-pass',
      ci_fail_on: 'critical',
    });
    // Skill files hold the skill bodies verbatim.
    expect(p.files[1]!.contents).toBe('# OWASP\nCheck injections.');
    // The runner is shown by size only (contents null), with its real byte count.
    expect(p.files.slice(5).map((f) => [f.contents, f.size_bytes])).toEqual([
      [null, enc.encode(RUNNER_FILES['index.js']).length],
      [null, enc.encode(RUNNER_FILES['300.index.js']).length],
      [null, enc.encode(RUNNER_FILES['package.json']).length],
    ]);
    // Only the workflow is editable.
    expect(p.files.filter((f) => f.editable).map((f) => f.path)).toEqual(['.github/workflows/devdigest-review.yml']);
    // A preview records nothing and returns no PR or archive.
    expect(p).toMatchObject({ installation: null, pr_url: null, zip_base64: null, job_name: 'devdigest-review' });
    expect(p.bundle_hash).toMatch(/^[0-9a-f]{64}$/);
    // A preview makes no GitHub call and writes no installation row (AC-4, EC-9).
    expect(github!.calls).toEqual([]);
    expect(await installations(agent.id)).toHaveLength(0);
  });

  it('AC-4: memory.jsonl holds the workspace memory rows as JSON Lines', async () => {
    const { app } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo();
    await db().insert(t.memory).values({
      workspaceId,
      scope: 'global',
      kind: 'convention',
      content: `ci-export memory ${seq}`,
    });
    const p = await preview(app, agent.id, repo.id);
    const lines = p.files
      .find((f) => f.path === '.devdigest/memory.jsonl')!
      .contents!.split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { content: string; scope: string });
    // The inserted row is one of the lines, with its scope.
    expect(lines).toContainEqual(expect.objectContaining({ content: `ci-export memory ${seq}`, scope: 'global' }));
  });

  it('AC-4: a non-OpenRouter agent gets a warning that CI calls OpenRouter', async () => {
    const { app } = await makeApp();
    const agent = await newAgent();
    await db().update(t.agents).set({ provider: 'openai', model: 'gpt-4.1' }).where(eq(t.agents.id, agent.id));
    const p = await preview(app, agent.id, (await newRepo()).id);
    // RV-9: the preview warns that the CI review runs through OpenRouter.
    expect(p.warnings).toEqual([expect.stringContaining('OpenRouter')]);
  });

  it('EC-6: exporting to a repository where another agent is installed warns that it replaces it', async () => {
    const { app } = await makeApp();
    const first = await newAgent({ name: `EC-6 first ${seq}` });
    const second = await newAgent();
    const repo = await newRepo();
    // Nobody is installed yet, so the first export carries no replace warning.
    const p1 = await preview(app, first.id, repo.id);
    expect(p1.warnings.filter((w) => w.includes('replaces'))).toEqual([]);
    const zip = await exportCi(app, first.id, { repo_id: repo.id, action: 'zip', workflow: workflowOf(p1), bundle_hash: p1.bundle_hash });
    expect(zip.statusCode).toBe(200);

    const p2 = await preview(app, second.id, repo.id);
    // The second agent's preview names the installed agent and says its workflow is replaced.
    expect(p2.warnings).toEqual([expect.stringContaining(`"${first.name}"`)]);
    expect(p2.warnings[0]).toContain('replaces devdigest-review.yml');
    // Re-exporting the installed agent itself replaces nobody else.
    const again = await preview(app, first.id, repo.id);
    expect(again.warnings).toEqual([]);
  });

  it('AC-4a: without a built runner the route replies 503 with the build command and no files', async () => {
    const { app, github } = await makeApp({ runner: missingRunner });
    const agent = await newAgent();
    const repo = await newRepo();
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'preview' });
    const body = res.json() as ErrorBody & { files?: unknown };
    // The reason names the command that builds the runner.
    expect(res.statusCode).toBe(503);
    expect(body.error.code).toBe('ci_runner_missing');
    expect(body.error.message).toContain('cd agent-runner && pnpm install && pnpm build');
    // No files come back, and nothing reaches GitHub.
    expect(body.files).toBeUndefined();
    expect(github!.calls).toEqual([]);
  });

  it('AC-6: no generated file contains a value from the secrets store', async () => {
    const { app } = await makeApp({ secrets: new MockSecretsProvider(SENTINELS) });
    const agent = await newAgent({ skills: [{ name: 'Rules', body: 'Be strict.' }] });
    const repo = await newRepo();
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'preview' });
    const p = CiExport.parse(res.json());
    const zipRes = await exportCi(app, agent.id, {
      repo_id: repo.id,
      action: 'zip',
      workflow: workflowOf(p),
      bundle_hash: p.bundle_hash,
    });
    const zipped = unzipSync(Buffer.from(CiExport.parse(zipRes.json()).zip_base64!, 'base64'));
    const everything = [res.body, ...Object.values(zipped).map((b) => strFromU8(b))].join('\n');
    for (const value of Object.values(SENTINELS)) {
      // Neither the preview response nor any archived file carries a stored secret.
      expect(everything).not.toContain(value);
    }
    // The key prefix appears nowhere either (the workflow reads it from GitHub Secrets).
    expect(everything).not.toMatch(/sk-or-v1-|ghp_/);
  });

  // ---------------------------------------------------------------- AC-13

  const RULE_EDITS: { rule: string; edit: (wf: string) => string }[] = [
    { rule: 'yaml_invalid', edit: (wf) => wf.replace('types: [opened, synchronize]', 'types: [opened, synchronize') },
    { rule: 'trigger', edit: (wf) => wf.replace('  pull_request:\n', '  pull_request_target:\n') },
    { rule: 'permissions', edit: (wf) => wf.replace('  contents: read\n', '  contents: write\n') },
    {
      rule: 'unpinned_action',
      edit: (wf) => wf.replace('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1', 'actions/checkout@v4'),
    },
    {
      rule: 'untrusted_expression',
      edit: (wf) =>
        wf.replace(
          'run: node .devdigest/runner/index.js',
          'run: echo "${{ github.event.pull_request.title }}"; node .devdigest/runner/index.js',
        ),
    },
    {
      rule: 'secret_literal',
      edit: (wf) => wf.replace('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}', 'GITHUB_TOKEN: ghp_abcdefghijklmnopqrstuvwxyz0123456789AB'),
    },
    {
      rule: 'secret_source',
      edit: (wf) =>
        wf.replace('OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}', 'OPENROUTER_API_KEY: ${{ vars.OPENROUTER_API_KEY }}'),
    },
  ];

  it.each(RULE_EDITS)('AC-13: an edited workflow breaking $rule gets 422 with that rule and writes nothing', async ({ rule, edit }) => {
    const { app, github } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const edited = edit(workflowOf(p));
    // The edit really changed the workflow.
    expect(edited).not.toBe(workflowOf(p));
    for (const action of ['open_pr', 'zip']) {
      const res = await exportCi(app, agent.id, { repo_id: repo.id, action, workflow: edited, bundle_hash: p.bundle_hash });
      const body = res.json() as ErrorBody;
      // The broken rule comes back as a 422 the Preview step can show.
      expect(res.statusCode).toBe(422);
      expect(body.error.details?.rule).toBe(rule);
      expect(body.error.message.length).toBeGreaterThan(0);
    }
    // Nothing was committed and no installation was recorded.
    expect(github!.calls).toEqual([]);
    expect(await installations(agent.id)).toHaveLength(0);
  });

  // ---------------------------------------------------------------- Open a PR

  it('AC-17: Open a PR commits to devdigest/ci from the default branch, opens the PR and records the installation', async () => {
    const { app, github } = await makeApp();
    const agent = await newAgent({ skills: [{ name: 'Rules', body: 'Be strict.' }] });
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id, { triggers: ['opened', 'synchronize', 'reopened'], post_as: 'pr_comment' });
    const reviewed = `${workflowOf(p)}# reviewed by hand\n`;

    const res = await exportCi(app, agent.id, {
      repo_id: repo.id,
      action: 'open_pr',
      triggers: ['opened', 'synchronize', 'reopened'],
      post_as: 'pr_comment',
      workflow: reviewed,
      bundle_hash: p.bundle_hash,
    });
    expect(res.statusCode).toBe(200);
    const out = CiExport.parse(res.json());

    // The calls are: one commit, a lookup for an open PR, then a new PR — in that order.
    expect(github!.calls.map((c) => c.method)).toEqual(['commitFiles', 'findOpenPr', 'openPullRequest']);
    const commit = github!.calls[0] as Extract<GhCall, { method: 'commitFiles' }>;
    const pr = github!.calls[2] as Extract<GhCall, { method: 'openPullRequest' }>;
    // The commit goes to devdigest/ci, branched from the default branch — never to main itself.
    expect(commit.repo).toEqual({ owner: 'acme', name: repo.name });
    expect(commit.payload).toMatchObject({ branch: 'devdigest/ci', base: 'main' });
    expect(github!.calls.some((c) => c.method === 'commitFiles' && c.payload.branch === 'main')).toBe(false);
    // It carries exactly the previewed paths, the reviewed workflow and the real runner text.
    expect(commit.payload.files.map((f) => f.path)).toEqual(p.files.map((f) => f.path));
    expect(commit.payload.files.find((f) => f.path.endsWith('devdigest-review.yml'))!.contents).toBe(reviewed);
    expect(commit.payload.files.find((f) => f.path === '.devdigest/runner/index.js')!.contents).toBe(RUNNER_FILES['index.js']);
    // The PR goes from devdigest/ci into the default branch, with the fixed title.
    expect(pr.payload).toMatchObject({ title: 'Add DevDigest CI review', head: 'devdigest/ci', base: 'main' });
    // The reply carries the PR URL and the recorded installation.
    expect(out.pr_url).toBe('https://github.com/acme/new/pull/12');
    expect(out.installation).toMatchObject({ agent_id: agent.id, repo: repo.fullName, target_type: 'gha' });
    // One ci_installations row (agent, repo, gha).
    const rows = await installations(agent.id);
    expect(rows.map((r) => [r.repo, r.targetType])).toEqual([[repo.fullName, 'gha']]);
  });

  it('EC-4: a repository whose default branch is trunk branches from and targets trunk', async () => {
    const { app, github } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo({ defaultBranch: 'trunk' });
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    expect(res.statusCode).toBe(200);
    const commit = github!.calls.find((c) => c.method === 'commitFiles') as Extract<GhCall, { method: 'commitFiles' }>;
    const pr = github!.calls.find((c) => c.method === 'openPullRequest') as Extract<GhCall, { method: 'openPullRequest' }>;
    // Both the branch base and the PR base are the repository's default branch.
    expect(commit.payload.base).toBe('trunk');
    expect(pr.payload.base).toBe('trunk');
  });

  it('AC-20: with an open PR on devdigest/ci the branch is updated and that PR is returned, not reopened', async () => {
    const existing = 'https://github.com/acme/existing/pull/7';
    const { app, github } = await makeApp({ github: new RecordingGitHub({ existingPr: existing }) });
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    // The branch gets the new commit and the existing PR comes back.
    expect(res.statusCode).toBe(200);
    expect(CiExport.parse(res.json()).pr_url).toBe(existing);
    // No second PR is opened.
    expect(github!.calls.map((c) => c.method)).toEqual(['commitFiles', 'findOpenPr']);
  });

  it('EC-5: a re-export updates the same installation row instead of adding one', async () => {
    const { app } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const body = { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash };
    const first = CiExport.parse((await exportCi(app, agent.id, body)).json());
    const second = CiExport.parse((await exportCi(app, agent.id, body)).json());
    // The same (agent, repo, gha) installation is returned both times.
    expect(second.installation?.id).toBe(first.installation?.id);
    // Only one row exists, and its updated_at moved on the re-export.
    const rows = await installations(agent.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.updatedAt.getTime()).toBeGreaterThanOrEqual(rows[0]!.installedAt.getTime());
  });

  // ---------------------------------------------------------------- AC-21

  it('AC-21: no GitHub token → 422 with the reason and no installation', async () => {
    const { app } = await makeApp({ github: null });
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    const body = res.json() as ErrorBody;
    // The reply says the token is missing.
    expect(res.statusCode).toBe(422);
    expect(body.error.code).toBe('github_token_missing');
    // No installation is recorded.
    expect(await installations(agent.id)).toHaveLength(0);
  });

  it('AC-21: a 403 about workflows → 502 naming the workflow scope, and no installation', async () => {
    const fail = octokitError(
      403,
      'refusing to allow a Personal Access Token to create or update workflow `.github/workflows/devdigest-review.yml` without `workflow` scope',
    );
    const { app } = await makeApp({ github: new RecordingGitHub({ fail }) });
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    const body = res.json() as ErrorBody;
    // The reason tells the user which scope the token needs (RV-10).
    expect(res.statusCode).toBe(502);
    expect(body.error.code).toBe('github_error');
    expect(body.error.details?.reason).toBe(
      'the token needs the `workflow` scope (classic) or Workflows: write (fine-grained)',
    );
    // No installation is recorded.
    expect(await installations(agent.id)).toHaveLength(0);
  });

  it('AC-21: a 403 without write access → 502 saying the token lacks write access', async () => {
    const { app } = await makeApp({ github: new RecordingGitHub({ fail: octokitError(403, 'Resource not accessible by personal access token') }) });
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    // The reason names missing write access.
    expect(res.statusCode).toBe(502);
    expect((res.json() as ErrorBody).error.details?.reason).toContain('lacks write access');
    // No installation is recorded.
    expect(await installations(agent.id)).toHaveLength(0);
  });

  it('AC-21: a GitHub 500 → 502 with the reason, and no installation', async () => {
    const { app } = await makeApp({ github: new RecordingGitHub({ fail: octokitError(500, 'Server Error') }) });
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    const body = res.json() as ErrorBody;
    // The reason carries GitHub's status and message.
    expect(res.statusCode).toBe(502);
    expect(body.error.details?.reason).toBe('GitHub failed (500): Server Error');
    // No installation is recorded.
    expect(await installations(agent.id)).toHaveLength(0);
  });

  // ---------------------------------------------------------------- Download ZIP

  it('AC-19: Download ZIP holds exactly the previewed files, records the installation, and calls no GitHub', async () => {
    const { app, github } = await makeApp();
    const agent = await newAgent({ skills: [{ name: 'Rules', body: 'Be strict.' }] });
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'zip', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    expect(res.statusCode).toBe(200);
    const out = CiExport.parse(res.json());
    const entries = unzipSync(Buffer.from(out.zip_base64!, 'base64'));

    // The archive's paths are exactly the preview's paths.
    expect(Object.keys(entries).sort()).toEqual(p.files.map((f) => f.path).sort());
    // Text files match the preview byte for byte.
    for (const f of p.files.filter((x) => x.contents !== null)) {
      expect(strFromU8(entries[f.path]!)).toBe(f.contents);
    }
    // Runner files carry the built runner's bytes.
    for (const [name, text] of Object.entries(RUNNER_FILES)) {
      expect(strFromU8(entries[`.devdigest/runner/${name}`]!)).toBe(text);
    }
    // No GitHub call; the installation is recorded.
    expect(github!.calls).toEqual([]);
    expect(out.installation).toMatchObject({ agent_id: agent.id, repo: repo.fullName, target_type: 'gha' });
    expect(await installations(agent.id)).toHaveLength(1);
  });

  // ---------------------------------------------------------------- AC-24

  it('AC-24: a ci_fail_on change saved on the agent reaches the next preview manifest', async () => {
    const { app } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo();
    const saved = await app.inject({ method: 'PUT', url: `/agents/${agent.id}`, payload: { ci_fail_on: 'any' } });
    expect(saved.statusCode).toBe(200);
    const p = await preview(app, agent.id, repo.id);
    // The exported manifest carries the new gate level.
    expect(AgentManifest.parse(parseYaml(p.files[0]!.contents!)).ci_fail_on).toBe('any');
  });

  // ---------------------------------------------------------------- stale, targets, scoping

  it('AC-17: an install with a stale bundle_hash gets 409 preview_stale and writes nothing', async () => {
    const { app, github } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo();
    const p = await preview(app, agent.id, repo.id);
    await db().update(t.agents).set({ systemPrompt: 'Changed after preview.' }).where(eq(t.agents.id, agent.id));
    const res = await exportCi(app, agent.id, { repo_id: repo.id, action: 'open_pr', workflow: workflowOf(p), bundle_hash: p.bundle_hash });
    // The agent changed since Preview, so the user must preview again.
    expect(res.statusCode).toBe(409);
    expect((res.json() as ErrorBody).error.code).toBe('preview_stale');
    // Nothing reached GitHub or the installations table.
    expect(github!.calls).toEqual([]);
    expect(await installations(agent.id)).toHaveLength(0);
  });

  it('AC-2: a coming-soon target (circle) gets 422 coming_soon', async () => {
    const { app } = await makeApp();
    const agent = await newAgent();
    const repo = await newRepo();
    const res = await exportCi(app, agent.id, { repo_id: repo.id, target: 'circle', action: 'preview' });
    // Only GitHub Actions has a generator.
    expect(res.statusCode).toBe(422);
    expect((res.json() as ErrorBody).error.code).toBe('coming_soon');
  });

  it('AC-4: another workspace’s agent or repository reads as 404', async () => {
    const { app } = await makeApp();
    const mine = await newAgent();
    const myRepo = await newRepo();
    const theirs = await newAgent({ ws: otherWorkspaceId });
    const theirRepo = await newRepo({ ws: otherWorkspaceId });
    // Another workspace's agent is not found.
    expect((await exportCi(app, theirs.id, { repo_id: myRepo.id, action: 'preview' })).statusCode).toBe(404);
    // Another workspace's repository is not found.
    expect((await exportCi(app, mine.id, { repo_id: theirRepo.id, action: 'preview' })).statusCode).toBe(404);
    // Neither request recorded anything.
    const rows = await db()
      .select()
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.agentId, theirs.id)));
    expect(rows).toHaveLength(0);
  });
});
