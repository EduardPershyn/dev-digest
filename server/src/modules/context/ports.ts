import type { ContextDocType } from '@devdigest/shared';
import type { RepoRecord } from '../_shared/records.js';
import type { ContextUsageRow } from './helpers.js';

/**
 * M5 — Project Context application ports (specs/M5-project-context.md).
 * Drizzle implements `ContextStore` (./repository.ts); routes.ts wires the
 * contained clone reads and the tokenizer from the container.
 */

/** Who a set of attached paths belongs to. */
export interface ContextOwner {
  kind: 'agent' | 'skill';
  id: string;
}

/** The attachments a run inherits: the agent's own, then each enabled skill's, in link order. */
export interface AgentRunAttachments {
  agentPaths: string[];
  skills: { name: string; paths: string[] }[];
}

/** Persistence of attachments (paths only, AC-8). Always workspace-scoped. */
export interface ContextStore {
  /** The repo, if it belongs to the workspace. */
  findRepo(workspaceId: string, repoId: string): Promise<RepoRecord | undefined>;
  agentInWorkspace(workspaceId: string, agentId: string): Promise<boolean>;
  skillInWorkspace(workspaceId: string, skillId: string): Promise<boolean>;
  /** The owner's attached paths for the repository, in saved order. */
  getPaths(owner: ContextOwner, repoId: string): Promise<string[]>;
  /** One transaction: delete the owner's paths for the repository, insert `paths` with positions. */
  replacePaths(owner: ContextOwner, repoId: string, paths: string[]): Promise<void>;
  /**
   * Who uses which path in this repository: agents attached directly or via a
   * skill enabled on the agent and globally (may repeat), and skills.
   */
  usage(
    workspaceId: string,
    repoId: string,
  ): Promise<{ agents: ContextUsageRow[]; skills: ContextUsageRow[] }>;
  /** The agent's paths, then those of each skill enabled on it and globally, in `agent_skills.order`. */
  forAgentRun(workspaceId: string, agentId: string, repoId: string): Promise<AgentRunAttachments>;
}

/** Read-only, containment-checked access to a clone (`platform/contained-read`). Never throws. */
export interface RepoCheckout {
  /** Direct children of `rel` ('' = root); [] when unreadable. Symlinks are not dirs. */
  list(clonePath: string, rel: string): Promise<{ name: string; dir: boolean }[]>;
  /** File text, or null when it can't be read safely (escape, missing, too big). */
  read(clonePath: string, rel: string): Promise<string | null>;
}

/** Token counter (tiktoken in prod). */
export interface TokenCounter {
  count(text: string): number;
}

/** One document resolved for a review run; `text: null` → recorded `missing`. */
export interface ReviewContextDoc {
  path: string;
  type: ContextDocType;
  source: string;
  text: string | null;
}

export type ReviewContextResolution =
  | { status: 'not_cloned' }
  | { status: 'ok'; docs: ReviewContextDoc[] };
