import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { RepoRow } from '../../db/rows.js';
import type { ContextUsageRow } from './helpers.js';
import type { AgentRunAttachments, ContextOwner, ContextStore } from './ports.js';

/**
 * M5 — Project Context attachments. Owns `agent_context_docs` and
 * `skill_context_docs` (paths + positions only); reads `repos`, `agents`,
 * `skills` and `agent_skills` for workspace scoping and inheritance.
 */
export class ContextRepository implements ContextStore {
  constructor(private db: Db) {}

  async findRepo(workspaceId: string, repoId: string): Promise<RepoRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row;
  }

  async agentInWorkspace(workspaceId: string, agentId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)));
    return row !== undefined;
  }

  async skillInWorkspace(workspaceId: string, skillId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.skills.id })
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)));
    return row !== undefined;
  }

  async getPaths(owner: ContextOwner, repoId: string): Promise<string[]> {
    if (owner.kind === 'agent') {
      const rows = await this.db
        .select({ path: t.agentContextDocs.path })
        .from(t.agentContextDocs)
        .where(and(eq(t.agentContextDocs.agentId, owner.id), eq(t.agentContextDocs.repoId, repoId)))
        .orderBy(asc(t.agentContextDocs.position));
      return rows.map((r) => r.path);
    }
    const rows = await this.db
      .select({ path: t.skillContextDocs.path })
      .from(t.skillContextDocs)
      .where(and(eq(t.skillContextDocs.skillId, owner.id), eq(t.skillContextDocs.repoId, repoId)))
      .orderBy(asc(t.skillContextDocs.position));
    return rows.map((r) => r.path);
  }

  async replacePaths(owner: ContextOwner, repoId: string, paths: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (owner.kind === 'agent') {
        await tx
          .delete(t.agentContextDocs)
          .where(and(eq(t.agentContextDocs.agentId, owner.id), eq(t.agentContextDocs.repoId, repoId)));
        if (paths.length === 0) return;
        await tx
          .insert(t.agentContextDocs)
          .values(paths.map((path, position) => ({ agentId: owner.id, repoId, path, position })));
        return;
      }
      await tx
        .delete(t.skillContextDocs)
        .where(and(eq(t.skillContextDocs.skillId, owner.id), eq(t.skillContextDocs.repoId, repoId)));
      if (paths.length === 0) return;
      await tx
        .insert(t.skillContextDocs)
        .values(paths.map((path, position) => ({ skillId: owner.id, repoId, path, position })));
    });
  }

  async usage(
    workspaceId: string,
    repoId: string,
  ): Promise<{ agents: ContextUsageRow[]; skills: ContextUsageRow[] }> {
    const direct = await this.db
      .select({ path: t.agentContextDocs.path, id: t.agents.id, name: t.agents.name })
      .from(t.agentContextDocs)
      .innerJoin(t.agents, eq(t.agentContextDocs.agentId, t.agents.id))
      .where(and(eq(t.agentContextDocs.repoId, repoId), eq(t.agents.workspaceId, workspaceId)));
    const skills = await this.db
      .select({ path: t.skillContextDocs.path, id: t.skills.id, name: t.skills.name })
      .from(t.skillContextDocs)
      .innerJoin(t.skills, eq(t.skillContextDocs.skillId, t.skills.id))
      .where(and(eq(t.skillContextDocs.repoId, repoId), eq(t.skills.workspaceId, workspaceId)));
    // Agents that inherit a path through a skill enabled on them AND globally.
    const inherited = await this.db
      .select({ path: t.skillContextDocs.path, id: t.agents.id, name: t.agents.name })
      .from(t.skillContextDocs)
      .innerJoin(t.skills, eq(t.skillContextDocs.skillId, t.skills.id))
      .innerJoin(t.agentSkills, eq(t.agentSkills.skillId, t.skills.id))
      .innerJoin(t.agents, eq(t.agentSkills.agentId, t.agents.id))
      .where(
        and(
          eq(t.skillContextDocs.repoId, repoId),
          eq(t.skills.workspaceId, workspaceId),
          eq(t.skills.enabled, true),
          eq(t.agentSkills.enabled, true),
          eq(t.agents.workspaceId, workspaceId),
        ),
      );
    return { agents: [...direct, ...inherited], skills };
  }

  async forAgentRun(
    workspaceId: string,
    agentId: string,
    repoId: string,
  ): Promise<AgentRunAttachments> {
    const agentRows = await this.db
      .select({ path: t.agentContextDocs.path })
      .from(t.agentContextDocs)
      .innerJoin(t.agents, eq(t.agentContextDocs.agentId, t.agents.id))
      .where(
        and(
          eq(t.agentContextDocs.agentId, agentId),
          eq(t.agentContextDocs.repoId, repoId),
          eq(t.agents.workspaceId, workspaceId),
        ),
      )
      .orderBy(asc(t.agentContextDocs.position));
    const skillRows = await this.db
      .select({
        skillId: t.skills.id,
        name: t.skills.name,
        path: t.skillContextDocs.path,
      })
      .from(t.agentSkills)
      .innerJoin(t.skills, eq(t.agentSkills.skillId, t.skills.id))
      .innerJoin(
        t.skillContextDocs,
        and(eq(t.skillContextDocs.skillId, t.skills.id), eq(t.skillContextDocs.repoId, repoId)),
      )
      .where(
        and(
          eq(t.agentSkills.agentId, agentId),
          eq(t.agentSkills.enabled, true),
          eq(t.skills.enabled, true),
          eq(t.skills.workspaceId, workspaceId),
        ),
      )
      .orderBy(asc(t.agentSkills.order), asc(t.skills.name), asc(t.skillContextDocs.position));
    const skills: AgentRunAttachments['skills'] = [];
    let current: { id: string; name: string; paths: string[] } | undefined;
    for (const r of skillRows) {
      if (!current || current.id !== r.skillId) {
        current = { id: r.skillId, name: r.name, paths: [] };
        skills.push(current);
      }
      current.paths.push(r.path);
    }
    return {
      agentPaths: agentRows.map((r) => r.path),
      skills: skills.map(({ name, paths }) => ({ name, paths })),
    };
  }
}
