import type {
  BlastRadiusResponse,
  LLMProvider,
  PrBrief,
  PrIntentRecord,
} from '@devdigest/shared';
import type { BriefRecord, PrFileRecord, PullRecord, RepoRecord } from '../_shared/records.js';

/**
 * M5 — PR Brief application ports (specs/M5-pr-brief.md). Wired in `routes.ts`
 * from the container; the service never sees Drizzle, an SDK or another
 * module's internals.
 */

/** `pr_brief` plus the reads the brief needs from PRs, files and agents. */
export interface BriefStore {
  /** Workspace-scoped PR lookup; undefined when the PR is not in the workspace. */
  getPullWithRepo(
    workspaceId: string,
    prId: string,
  ): Promise<{ pull: PullRecord; repo: RepoRecord } | undefined>;
  getPrFiles(prId: string): Promise<PrFileRecord[]>;
  get(prId: string): Promise<BriefRecord | undefined>;
  upsert(prId: string, brief: PrBrief): Promise<void>;
  /** Enabled agents of the workspace in agent order (`created_at, id`, RV-2). */
  enabledAgentIds(workspaceId: string): Promise<string[]>;
}

/** The stored intent (`container.intentService`); never classifies. */
export interface IntentReader {
  get(workspaceId: string, prId: string): Promise<PrIntentRecord | null>;
}

/** pino-compatible `(obj, msg)` logger; the route passes `req.log`. */
export interface BriefLogger {
  info(obj: unknown, msg?: string): void;
}

/** The PR's Blast Radius (`container.blastService`); no model call. */
export interface BlastReader {
  forPull(workspaceId: string, prId: string, log: BriefLogger): Promise<BlastRadiusResponse>;
}

/** One attached document of an agent run; `text: null` → unreadable (missing). */
export interface ContextDoc {
  path: string;
  text: string | null;
}

/** Same shape as the context module's resolution; defined here, never imported. */
export type ContextDocsResolution =
  | { status: 'not_cloned' }
  | { status: 'ok'; docs: ContextDoc[] };

/** Documents attached for a repo to an agent and its enabled skills (`container.contextService`). */
export interface ContextDocs {
  forReview(workspaceId: string, agentId: string, repo: RepoRecord): Promise<ContextDocsResolution>;
}

/** The `risk_brief` model resolved from Settings. */
export interface BriefModel {
  resolve(workspaceId: string): Promise<{ llm: LLMProvider; provider: string; model: string }>;
}

/** Token counter (tiktoken cl100k in the studio). */
export interface TokenCounter {
  count(text: string): number;
}
