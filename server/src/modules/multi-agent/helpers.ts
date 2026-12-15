/**
 * SPEC-04 — finding grouping for a multi-agent run (domain ring, pure).
 *
 * Groups are computed on every read and never stored (S-4). The rule (AC-25): findings of
 * different agents share a group when they cite the same file (string equality — paths are
 * never resolved), their line ranges overlap (inclusive), and they have the same category or
 * ≥ TITLE_OVERLAP_MIN of the shorter title's normalized words. Grouping is "fixed order, first
 * fit" (RV-1), so the same findings give the same groups in any input order (AC-26).
 */
import type { FindingGroup, FindingRecord, MultiAgentRunAgent } from '@devdigest/shared';
import { TITLE_OVERLAP_MIN } from './constants.js';

/** The finding fields the grouping reads. */
export type GroupableFinding = Pick<
  FindingRecord,
  'id' | 'severity' | 'category' | 'title' | 'file' | 'start_line' | 'end_line'
>;

/** One finding of the run with its attribution. */
export interface GroupableItem {
  finding: GroupableFinding;
  agentId: string | null;
  runId: string;
}

/** One agent run of the run: who could have flagged a group, and whether it finished. */
export interface GroupableAgent {
  agentId: string | null;
  runId: string;
  status: MultiAgentRunAgent['status'];
}

/** Lower-cased title words with punctuation removed, as a set. */
export function normalizeTitleWords(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  return new Set(words);
}

/** Shared words ÷ words of the shorter title; 0 when either title has no word. */
export function titleOverlap(a: string, b: string): number {
  const wa = normalizeTitleWords(a);
  const wb = normalizeTitleWords(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

/** Same file, overlapping lines (inclusive) and a similar meaning. Agents are not considered. */
export function similar(f: GroupableFinding, g: GroupableFinding): boolean {
  if (f.file !== g.file) return false;
  if (f.start_line > g.end_line || g.start_line > f.end_line) return false;
  return f.category === g.category || titleOverlap(f.title, g.title) >= TITLE_OVERLAP_MIN;
}

/** An agent run's identity for "one member per agent": the agent, or the run once it is deleted. */
function agentKey(agentId: string | null, runId: string): string {
  return agentId ?? runId;
}

/** Code-unit string order: deterministic, independent of locale. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareItems(a: GroupableItem, b: GroupableItem): number {
  return (
    cmp(a.finding.file, b.finding.file) ||
    a.finding.start_line - b.finding.start_line ||
    a.finding.end_line - b.finding.end_line ||
    cmp(agentKey(a.agentId, a.runId), agentKey(b.agentId, b.runId)) ||
    cmp(a.finding.id, b.finding.id)
  );
}

/**
 * Place every finding in exactly one group. Walk the findings in a fixed order (file, start
 * line, end line, agent, finding id); each joins the first group that has no finding of its
 * agent yet and has a member it is similar to, or opens a new group. A group's id, location and
 * title are its first member's. `conflict`: the members' severities differ, or a `done` agent
 * of the run has no member. Output order: by file, then start line.
 */
export function groupFindings(items: GroupableItem[], agents: GroupableAgent[]): FindingGroup[] {
  const sorted = [...items].sort(compareItems);
  const open: Array<{ keys: Set<string>; members: GroupableItem[] }> = [];

  for (const it of sorted) {
    const key = agentKey(it.agentId, it.runId);
    const target = open.find(
      (g) => !g.keys.has(key) && g.members.some((m) => similar(m.finding, it.finding)),
    );
    if (target) {
      target.keys.add(key);
      target.members.push(it);
    } else {
      open.push({ keys: new Set([key]), members: [it] });
    }
  }

  const doneKeys = agents
    .filter((a) => a.status === 'done')
    .map((a) => agentKey(a.agentId, a.runId));

  // Groups are opened in walk order, so they are already ordered by their first member's file
  // and start line.
  return open.map(({ keys, members }) => {
    const first = members[0]!.finding;
    const severities = new Set(members.map((m) => m.finding.severity));
    const conflict = severities.size > 1 || doneKeys.some((k) => !keys.has(k));
    return {
      id: first.id,
      file: first.file,
      start_line: first.start_line,
      end_line: first.end_line,
      title: first.title,
      members: members.map((m) => ({
        finding_id: m.finding.id,
        agent_id: m.agentId,
        run_id: m.runId,
        severity: m.finding.severity,
        title: m.finding.title,
      })),
      conflict,
    };
  });
}
