import type { PrFileRecord, PullRecord } from '../_shared/records.js';
import type { RepoIntel } from '../repo-intel/types.js';

/**
 * M4 — Blast Radius application ports. No LLM, git or GitHub port on purpose: the route is
 * structurally unable to call a model or rebuild the index. Wired in `routes.ts`.
 */

/** Read-only view of a PR and its stored files (`container.reviewRepo`). */
export interface BlastSource {
  /** Workspace-scoped PR lookup; undefined when the PR is not in the workspace. */
  getPull(workspaceId: string, prId: string): Promise<PullRecord | undefined>;
  getPrFiles(prId: string): Promise<PrFileRecord[]>;
}

/** The one repo-intel read this module makes (`container.repoIntel`). */
export type BlastIndex = Pick<RepoIntel, 'getBlastRadius'>;

/** Structured info sink (pino-compatible `(obj, msg)`; the route passes `req.log`). */
export interface BlastLogger {
  info(obj: unknown, msg?: string): void;
}
