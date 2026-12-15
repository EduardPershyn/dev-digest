import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  AgentCi,
  AgentManifest,
  CiExport,
  CiExportInput,
  CiFile,
  CiInstallation,
  CiInstallationSummary,
  CiResultArtifact,
  CiRun,
  CiRunList,
} from '@devdigest/shared';

/**
 * SPEC-04 — the Export-to-CI contracts exist twice (server and client `@devdigest/shared`
 * copies) and must stay byte-identical. Fixtures are parsed with the server copy; byte identity
 * makes that a parse with the client copy too (the server CI lane installs no client deps).
 */

const repoRoot = path.resolve(__dirname, '..', '..');
const SERVER_COPY = path.join(repoRoot, 'server/src/vendor/shared/contracts/ci.ts');
const CLIENT_COPY = path.join(repoRoot, 'client/src/vendor/shared/contracts/ci.ts');

const installation = {
  id: 'i1',
  agent_id: 'a1',
  repo: 'acme/api',
  target_type: 'gha',
  installed_at: '2026-12-15T10:00:00.000Z',
};

const run = {
  id: 'r1',
  github_run_id: 123456789012,
  ci_installation_id: 'i1',
  agent_id: 'a1',
  agent_name: 'Security',
  repo: 'acme/api',
  pr_number: 7,
  pr_id: null,
  status: 'failed',
  reason: null,
  findings_count: 2,
  blockers: 1,
  cost_usd: 0.0123,
  duration_ms: 42000,
  github_url: 'https://github.com/acme/api/actions/runs/123456789012',
  artifact_agent: 'Security',
  agent_mismatch: false,
  ran_at: '2026-12-15T10:05:00.000Z',
};

describe('SPEC-04 CI contracts', () => {
  it('the server and client copies of contracts/ci.ts are byte-identical', () => {
    // Both packages must validate the same shapes; any drift between the copies fails here.
    expect(readFileSync(CLIENT_COPY, 'utf8')).toBe(readFileSync(SERVER_COPY, 'utf8'));
  });

  it('the CI section is gone from both eval-ci.ts copies (one home for each contract)', () => {
    for (const side of ['server', 'client']) {
      const text = readFileSync(
        path.join(repoRoot, `${side}/src/vendor/shared/contracts/eval-ci.ts`),
        'utf8',
      );
      // The CI contracts moved to ci.ts; a second definition would clash in the barrel.
      expect(text).not.toMatch(/export const (AgentManifest|CiExport|CiRun|CiFile)\b/);
    }
  });

  it('CiExportInput applies the spec defaults (preview, gha, opened+synchronize, github_review)', () => {
    const parsed = CiExportInput.parse({ repo_id: '3f1c2a54-9d1e-4c1b-8f7a-2b3c4d5e6f70' });
    // AC-14: both default triggers on, GitHub review by default; a bare call is a preview.
    expect(parsed).toEqual({
      repo_id: '3f1c2a54-9d1e-4c1b-8f7a-2b3c4d5e6f70',
      target: 'gha',
      action: 'preview',
      triggers: ['opened', 'synchronize'],
      post_as: 'github_review',
    });
  });

  it('CiExportInput rejects an empty trigger list and an unknown trigger', () => {
    const repo_id = '3f1c2a54-9d1e-4c1b-8f7a-2b3c4d5e6f70';
    // AC-16: at least one trigger event is required.
    expect(CiExportInput.safeParse({ repo_id, triggers: [] }).success).toBe(false);
    // AC-8: only pull_request types the wizard offers are accepted.
    expect(CiExportInput.safeParse({ repo_id, triggers: ['labeled'] }).success).toBe(false);
  });

  it('parses one fixture of each response contract', () => {
    const file = { path: '.devdigest/runner/index.js', contents: null, editable: false, size_bytes: 10 };
    // The built runner is listed by size only (contents null).
    expect(CiFile.parse(file)).toEqual(file);
    // A preview carries no installation and no PR.
    expect(
      CiExport.parse({
        installation: null,
        files: [file],
        bundle_hash: 'abc',
        job_name: 'devdigest-review',
        pr_url: null,
        zip_base64: null,
        warnings: [],
      }).installation,
    ).toBeNull();
    // An installation round-trips unchanged.
    expect(CiInstallation.parse(installation)).toEqual(installation);
    // A run round-trips unchanged, including a GitHub run id above 2^31.
    expect(CiRun.parse(run)).toEqual(run);
    // The run list carries the degraded reason next to the stored runs (AC-32).
    expect(CiRunList.parse({ runs: [run], degraded: 'GitHub rate limit' }).degraded).toBe(
      'GitHub rate limit',
    );
    const summary = { ...installation, latest_run: { status: 'failed', ran_at: null }, superseded: false };
    // An installation summary carries its latest run's status (AC-22).
    expect(CiInstallationSummary.parse(summary)).toEqual(summary);
    // The agent CI view holds the count, installations, runs and degraded reason.
    expect(
      AgentCi.parse({ active_repos: 1, installations: [summary], runs: [run], degraded: null })
        .active_repos,
    ).toBe(1);
  });

  it('a manifest with the fields the export writes parses with AgentManifest', () => {
    // The fields buildManifest writes (step 2 serialises this object as YAML).
    const manifest = {
      name: 'Security',
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      system_prompt: 'You review for security.\n',
      skills: ['secrets'],
      strategy: 'auto',
      ci_fail_on: 'critical',
    };
    // AC-4: the runner reads the exported manifest with this same schema.
    expect(AgentManifest.parse(manifest)).toEqual({
      name: 'Security',
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      system_prompt: 'You review for security.\n',
      skills: ['secrets'],
      strategy: 'auto',
      ci_fail_on: 'critical',
    });
  });

  it('CiResultArtifact accepts the runner artifact and rejects a missing count', () => {
    const artifact = {
      findings_count: 1,
      critical: 1,
      warning: 0,
      suggestion: 0,
      cost_usd: null,
      duration_ms: 1200,
      agent: 'Security',
      version: '1',
      pr_number: 7,
    };
    // AC-30: a well-formed artifact validates.
    expect(CiResultArtifact.safeParse(artifact).success).toBe(true);
    // AC-30: an artifact without findings_count fails validation.
    const { findings_count: _omit, ...broken } = artifact;
    expect(CiResultArtifact.safeParse(broken).success).toBe(false);
  });
});
