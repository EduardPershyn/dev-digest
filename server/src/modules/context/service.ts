import { createHash } from 'node:crypto';
import type {
  ContextAttachments,
  ContextDoc,
  ContextDocList,
  ContextDocListItem,
  ContextDocText,
} from '@devdigest/shared';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.js';
import type { RepoRecord } from '../_shared/records.js';
import { EXCLUDED_SEGMENTS, MAX_CONTEXT_DOCS, TOKEN_CACHE_MAX_ENTRIES } from './constants.js';
import { docType, groupUsage, matchesContext, mergeContextPaths, splitDocPath } from './helpers.js';
import type {
  ContextOwner,
  ContextStore,
  RepoCheckout,
  ReviewContextResolution,
  TokenCounter,
} from './ports.js';

/**
 * M5 — Project Context use cases (specs/M5-project-context.md):
 *   - list: discover a clone's Markdown documents (containment-checked walk,
 *     globs, cap), count their tokens and join who uses each one;
 *   - read: one listed document's current text (preview);
 *   - attachments: read / replace an agent's or skill's ordered paths per repo;
 *   - forReview: the documents a review run adds, read from the clone.
 * ONE cached instance lives on the container (routes + the reviews pre-work).
 */
export interface ContextServiceDeps {
  store: ContextStore;
  checkout: RepoCheckout;
  tokens: TokenCounter;
  /** Discovery globs (`AppConfig.projectContextGlobs`); never empty. */
  globs: string[];
}

const EMPTY_USED_BY = { agents: [], skills: [] };

export class ContextService {
  /** `repoId:path` → sha1 of the text + its token count (NFR-2). */
  private tokenCache = new Map<string, { sha: string; tokens: number }>();

  constructor(private readonly deps: ContextServiceDeps) {}

  /** `GET /repos/:id/context`. */
  async list(workspaceId: string, repoId: string): Promise<ContextDocList> {
    const repo = await this.requireRepo(workspaceId, repoId);
    const roots = [...this.deps.globs];
    if (!repo.clonePath) return { cloned: false, roots, truncated: false, docs: [] };
    const clonePath = repo.clonePath;

    const { paths, truncated } = await this.discover(clonePath);
    const read = await Promise.all(
      paths.map(async (path) => ({ path, text: await this.deps.checkout.read(clonePath, path) })),
    );
    const usage = await this.deps.store.usage(workspaceId, repoId);
    const usedBy = groupUsage(usage.agents, usage.skills);

    const docs: ContextDocListItem[] = [];
    for (const { path, text } of read) {
      if (text === null) continue; // escape, too big or unreadable (AC-3)
      docs.push({ ...this.describe(repoId, path, text), used_by: usedBy.get(path) ?? EMPTY_USED_BY });
    }
    return { cloned: true, roots, truncated, docs };
  }

  /** `GET /repos/:id/context/doc?path=` — only a listed document (NFR-3). */
  async read(workspaceId: string, repoId: string, path: string): Promise<ContextDocText> {
    const repo = await this.requireRepo(workspaceId, repoId);
    const clonePath = this.requireClone(repo);
    const text = await this.readListed(clonePath, path, await this.discoveredSet(clonePath));
    if (text === null) throw new NotFoundError('Document not found');
    return { ...this.describe(repoId, path, text), text };
  }

  /** `GET /agents|skills/:id/context?repo_id=`. */
  async getAttachments(
    workspaceId: string,
    owner: ContextOwner,
    repoId: string,
  ): Promise<ContextAttachments> {
    await this.requireOwner(workspaceId, owner);
    await this.requireRepo(workspaceId, repoId);
    return { repo_id: repoId, paths: await this.deps.store.getPaths(owner, repoId) };
  }

  /**
   * `PUT /agents|skills/:id/context` — replace the ordered list (last save
   * wins, EC-14). A path is accepted only if it is listed now, or already
   * attached for this owner and repository (so a `missing` row survives a
   * reorder, AC-25). Anything else is a ValidationError.
   */
  async save(
    workspaceId: string,
    owner: ContextOwner,
    repoId: string,
    paths: string[],
  ): Promise<ContextAttachments> {
    await this.requireOwner(workspaceId, owner);
    const repo = await this.requireRepo(workspaceId, repoId);
    const clonePath = this.requireClone(repo);

    const attached = new Set(await this.deps.store.getPaths(owner, repoId));
    const fresh = paths.filter((p) => !attached.has(p));
    if (fresh.length > 0) {
      const discovered = await this.discoveredSet(clonePath);
      const rejected: string[] = [];
      for (const p of fresh) {
        if ((await this.readListed(clonePath, p, discovered)) === null) rejected.push(p);
      }
      if (rejected.length > 0) {
        throw new ValidationError('Some paths are not project-context documents of this repository', {
          paths: rejected,
        });
      }
    }
    await this.deps.store.replacePaths(owner, repoId, paths);
    return { repo_id: repoId, paths: [...paths] };
  }

  /**
   * The documents a review run of `agentId` adds, in merged order (AC-12).
   * Each path is re-checked against the globs and read through the
   * containment rule; a failure is `text: null` → `missing` (AC-18, EC-8, EC-9).
   */
  async forReview(
    workspaceId: string,
    agentId: string,
    repo: RepoRecord,
  ): Promise<ReviewContextResolution> {
    if (!repo.clonePath) return { status: 'not_cloned' };
    const clonePath = repo.clonePath;
    const { agentPaths, skills } = await this.deps.store.forAgentRun(workspaceId, agentId, repo.id);
    const merged = mergeContextPaths(agentPaths, skills);
    const docs = await Promise.all(
      merged.map(async ({ path, source }) => ({
        path,
        type: docType(path),
        source,
        text: matchesContext(path, this.deps.globs)
          ? await this.deps.checkout.read(clonePath, path)
          : null,
      })),
    );
    return { status: 'ok', docs };
  }

  // ---- internals -------------------------------------------------------------

  private async requireRepo(workspaceId: string, repoId: string): Promise<RepoRecord> {
    const repo = await this.deps.store.findRepo(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repository not found');
    return repo;
  }

  private requireClone(repo: RepoRecord): string {
    if (!repo.clonePath) throw new ConflictError('Repository is not cloned');
    return repo.clonePath;
  }

  private async requireOwner(workspaceId: string, owner: ContextOwner): Promise<void> {
    const ok =
      owner.kind === 'agent'
        ? await this.deps.store.agentInWorkspace(workspaceId, owner.id)
        : await this.deps.store.skillInWorkspace(workspaceId, owner.id);
    if (!ok) throw new NotFoundError(owner.kind === 'agent' ? 'Agent not found' : 'Skill not found');
  }

  /**
   * Walk the clone (never through a symlink — `list` reports them as files,
   * never into an excluded folder), keep the glob matches, sort, cap.
   */
  private async discover(clonePath: string): Promise<{ paths: string[]; truncated: boolean }> {
    const matches: string[] = [];
    const queue: string[] = [''];
    while (queue.length > 0) {
      const dir = queue.pop()!;
      const entries = await this.deps.checkout.list(clonePath, dir);
      for (const e of entries) {
        if (EXCLUDED_SEGMENTS.includes(e.name)) continue;
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.dir) queue.push(rel);
        else if (matchesContext(rel, this.deps.globs)) matches.push(rel);
      }
    }
    matches.sort();
    const truncated = matches.length > MAX_CONTEXT_DOCS;
    return { paths: truncated ? matches.slice(0, MAX_CONTEXT_DOCS) : matches, truncated };
  }

  private async discoveredSet(clonePath: string): Promise<Set<string>> {
    return new Set((await this.discover(clonePath)).paths);
  }

  /** The text of a path that `list` would show (discovered AND readable), else null. */
  private async readListed(
    clonePath: string,
    path: string,
    discovered: Set<string>,
  ): Promise<string | null> {
    if (!discovered.has(path)) return null;
    return this.deps.checkout.read(clonePath, path);
  }

  private describe(repoId: string, path: string, text: string): ContextDoc {
    return {
      path,
      ...splitDocPath(path),
      type: docType(path),
      tokens: this.countTokens(repoId, path, text),
      size: Buffer.byteLength(text, 'utf8'),
    };
  }

  private countTokens(repoId: string, path: string, text: string): number {
    const key = `${repoId}:${path}`;
    const sha = createHash('sha1').update(text).digest('hex');
    const hit = this.tokenCache.get(key);
    if (hit && hit.sha === sha) return hit.tokens;
    const tokens = text.length === 0 ? 0 : this.deps.tokens.count(text);
    if (this.tokenCache.size >= TOKEN_CACHE_MAX_ENTRIES) this.tokenCache.clear();
    this.tokenCache.set(key, { sha, tokens });
    return tokens;
  }
}
