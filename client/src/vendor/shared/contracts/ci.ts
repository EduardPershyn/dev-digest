import { z } from 'zod';
import { CiFailOn, Provider } from './knowledge.js';

/**
 * SPEC-04 — Export to CI + CI Runs contracts: the bundle the studio exports into a repository
 * (`POST /agents/:id/export-ci`), the installations it records, and the CI runs it ingests back
 * from GitHub Actions (`GET /ci/runs`, `GET /agents/:id/ci`).
 *
 * `AgentManifest` and `CiResultArtifact` are also read by `agent-runner/` through the server
 * barrel, so their shape must not change without changing the runner.
 *
 * This file is BYTE-IDENTICAL in `server/src/vendor/shared` and `client/src/vendor/shared`;
 * `server/test/ci-contracts.test.ts` fails on any difference. Edit both copies together.
 */

// ---------------------------------------------------------------- enums

export const CiTarget = z.enum(['gha', 'circle', 'jenkins', 'cli']);
export type CiTarget = z.infer<typeof CiTarget>;

/** `pull_request` event types the generated workflow may listen to. */
export const CiTrigger = z.enum(['opened', 'synchronize', 'reopened']);
export type CiTrigger = z.infer<typeof CiTrigger>;

/** How the runner publishes its result (`DEVDIGEST_POST_AS`). */
export const CiPostAs = z.enum(['github_review', 'pr_comment', 'none']);
export type CiPostAs = z.infer<typeof CiPostAs>;

export const CiExportAction = z.enum(['preview', 'open_pr', 'zip']);
export type CiExportAction = z.infer<typeof CiExportAction>;

export const CiRunStatus = z.enum(['succeeded', 'failed', 'no_findings', 'running']);
export type CiRunStatus = z.infer<typeof CiRunStatus>;

// ---------------------------------------------------------------- manifest + artifact

/**
 * AgentManifest — the agent contract shared by the studio and the CI runner.
 *
 * The studio WRITES this shape to `.devdigest/agents/<slug>.yaml`; the agent-runner READS it.
 * Keeping one Zod schema for both ends guarantees the formats never drift. `skills` are slugs
 * resolved to `.devdigest/skills/<slug>.md`.
 */
export const AgentManifest = z.object({
  name: z.string().min(1),
  provider: Provider.default('openrouter'),
  model: z.string().min(1),
  system_prompt: z.string(),
  // Tolerate both a missing key and an explicit `null` (YAML `skills:` with no
  // value parses to null, which `.default([])` does NOT catch) — normalize both
  // to an empty array so manifests without skills validate cleanly.
  skills: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  strategy: z.enum(['auto', 'single-pass', 'map-reduce']).default('auto'),
  // CI gate policy (see CiFailOn) — when the posted review should BLOCK
  // (REQUEST_CHANGES + fail the check) vs just comment. Default: block on critical.
  ci_fail_on: CiFailOn.default('critical'),
});
export type AgentManifest = z.infer<typeof AgentManifest>;
/** Caller-facing input type — `.default()` fields stay optional. */
export type AgentManifestInput = z.input<typeof AgentManifest>;

/**
 * The artifact shape uploaded by the CI runner (`devdigest-result.json`).
 * Ingested back on refresh to populate `ci_runs`.
 */
export const CiResultArtifact = z.object({
  findings_count: z.number().int(),
  critical: z.number().int().nullish(),
  warning: z.number().int().nullish(),
  suggestion: z.number().int().nullish(),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int().nullish(),
  agent: z.string(),
  version: z.string().nullish(),
  pr_number: z.number().int().nullish(),
});
export type CiResultArtifact = z.infer<typeof CiResultArtifact>;

// ---------------------------------------------------------------- export

/**
 * One file of the CI bundle. `contents` is null only for the built runner
 * (`.devdigest/runner/*`), which the Preview shows by size; only the workflow is editable.
 */
export const CiFile = z.object({
  path: z.string(),
  contents: z.string().nullable(),
  editable: z.boolean(),
  size_bytes: z.number().int().nonnegative(),
});
export type CiFile = z.infer<typeof CiFile>;

/** Request body for `POST /agents/:id/export-ci`. */
export const CiExportInput = z.object({
  repo_id: z.string().uuid(),
  target: CiTarget.default('gha'),
  action: CiExportAction.default('preview'),
  triggers: z.array(CiTrigger).min(1).default(['opened', 'synchronize']),
  post_as: CiPostAs.default('github_review'),
  /** The reviewed (possibly hand-edited) workflow text; required for `open_pr` / `zip`. */
  workflow: z.string().max(20_000).optional(),
  /** Hash of the previewed bundle; a mismatch on install means the agent changed. */
  bundle_hash: z.string().optional(),
});
export type CiExportInput = z.infer<typeof CiExportInput>;
/** Caller-facing input type — `.default()` fields stay optional (web hooks). */
export type CiExportInputBody = z.input<typeof CiExportInput>;

/** A persisted CI installation (mirrors `ci_installations`). */
export const CiInstallation = z.object({
  id: z.string(),
  agent_id: z.string(),
  repo: z.string(),
  target_type: CiTarget,
  installed_at: z.string(),
});
export type CiInstallation = z.infer<typeof CiInstallation>;

/** Response of `POST /agents/:id/export-ci`. */
export const CiExport = z.object({
  /** Null for a preview (nothing recorded). */
  installation: CiInstallation.nullable(),
  files: z.array(CiFile),
  bundle_hash: z.string(),
  /** The workflow job to mark as a required status check. */
  job_name: z.string(),
  pr_url: z.string().nullable(),
  /** The archive for `action: 'zip'`, base64-encoded. */
  zip_base64: z.string().nullable(),
  warnings: z.array(z.string()),
});
export type CiExport = z.infer<typeof CiExport>;

// ---------------------------------------------------------------- runs

/** A CI run ingested from GitHub Actions (mirrors `ci_runs`, joined to its agent). */
export const CiRun = z.object({
  id: z.string(),
  github_run_id: z.number().int(),
  ci_installation_id: z.string().nullable(),
  agent_id: z.string().nullable(),
  /** Null when the agent was deleted ("deleted agent"). */
  agent_name: z.string().nullable(),
  repo: z.string(),
  pr_number: z.number().int().nullable(),
  /** The imported PR, when the studio has it. */
  pr_id: z.string().nullable(),
  status: CiRunStatus,
  reason: z.string().nullable(),
  findings_count: z.number().int().nullable(),
  blockers: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  duration_ms: z.number().int().nullable(),
  /** Only `https://github.com/…` URLs are kept. */
  github_url: z.string().nullable(),
  /** The `agent` the artifact reported. */
  artifact_agent: z.string().nullable(),
  agent_mismatch: z.boolean(),
  ran_at: z.string().nullable(),
});
export type CiRun = z.infer<typeof CiRun>;

/** Response of `GET /ci/runs`. `degraded` holds why GitHub could not be read, if it couldn't. */
export const CiRunList = z.object({
  runs: z.array(CiRun),
  degraded: z.string().nullable(),
});
export type CiRunList = z.infer<typeof CiRunList>;

export const CiInstallationSummary = CiInstallation.extend({
  latest_run: z.object({ status: CiRunStatus, ran_at: z.string().nullable() }).nullable(),
  /** A later export of another agent to the same repository replaced this one. */
  superseded: z.boolean(),
});
export type CiInstallationSummary = z.infer<typeof CiInstallationSummary>;

/** Response of `GET /agents/:id/ci`. */
export const AgentCi = z.object({
  active_repos: z.number().int().nonnegative(),
  installations: z.array(CiInstallationSummary),
  runs: z.array(CiRun),
  degraded: z.string().nullable(),
});
export type AgentCi = z.infer<typeof AgentCi>;
