/* multi-agent.ts — pure rules of the multi-agent review (SPEC-04), shared by the PR-page
   picker, the Configure Run page and the results page. Groups and the `conflict` flag are
   computed by the server; these helpers only read them. */
import type {
  FindingGroup,
  MultiAgentRun,
  MultiAgentRunAgent,
  RunEstimate,
  Severity,
} from "@devdigest/shared";

/** Refetch interval of the results read while any agent is running (AC-20, S-5). */
export const MULTI_AGENT_POLL_MS = 2000;

export interface EstimateTotals {
  /** Largest checked time estimate (agents run side by side); null when none is known. */
  durationMs: number | null;
  /** Sum of the checked cost estimates; null when none is known. */
  costUsd: number | null;
  /** True when a checked agent lacks a time or a cost estimate (AC-8). */
  partial: boolean;
}

/** Totals for the checked agents: max of the times, sum of the costs (AC-9, AC-8). */
export function estimateTotals(
  checked: readonly string[],
  estimates: readonly RunEstimate[] | undefined,
): EstimateTotals {
  let durationMs: number | null = null;
  let costUsd: number | null = null;
  let partial = false;
  for (const id of checked) {
    const e = estimates?.find((x) => x.agent_id === id);
    if (e?.duration_ms != null) durationMs = Math.max(durationMs ?? 0, e.duration_ms);
    if (e?.cost_usd != null) costUsd = (costUsd ?? 0) + e.cost_usd;
    if (e?.duration_ms == null || e?.cost_usd == null) partial = true;
  }
  return { durationMs, costUsd, partial };
}

/** A duration in seconds with one decimal ("8.2s"). */
export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** True while any agent of the run is still running (AC-20). */
export function anyRunning(run: Pick<MultiAgentRun, "agents"> | undefined): boolean {
  return !!run?.agents.some((a) => a.status === "running");
}

/** What one agent concluded about a group: its finding, "did not flag", or its status. */
export type TakeLabel =
  | { severity: Severity; title: string }
  | "did_not_flag"
  | Exclude<MultiAgentRunAgent["status"], "done">;

export interface Take {
  runId: string;
  /** Null for a deleted agent ("Unknown agent", EC-4). */
  agentName: string | null;
  label: TakeLabel;
}

/** One take per agent of the run, in the run's agent order (AC-29, EC-14). */
export function takesFor(group: FindingGroup, agents: readonly MultiAgentRunAgent[]): Take[] {
  return agents.map((a) => {
    const member = group.members.find((m) => m.run_id === a.run_id);
    const label: TakeLabel = member
      ? { severity: member.severity, title: member.title }
      : a.status === "done"
        ? "did_not_flag"
        : a.status;
    return { runId: a.run_id, agentName: a.agent_name, label };
  });
}

/** The groups the disagreement section shows: only conflicts when the toggle is on (AC-30). */
export function visibleGroups(groups: readonly FindingGroup[], onlyConflicts: boolean): FindingGroup[] {
  return onlyConflicts ? groups.filter((g) => g.conflict) : [...groups];
}

/** Names of the other agents in a finding's group (AC-28); null = a deleted agent. */
export function othersInGroup(
  findingId: string,
  groups: readonly FindingGroup[],
  agents: readonly MultiAgentRunAgent[],
): (string | null)[] {
  const group = groups.find((g) => g.members.some((m) => m.finding_id === findingId));
  if (!group) return [];
  return group.members
    .filter((m) => m.finding_id !== findingId)
    .map((m) => agents.find((a) => a.run_id === m.run_id)?.agent_name ?? null);
}

/** Header numbers: the longest agent duration (G-9) and the total known cost (AC-21). */
export function headerTotals(agents: readonly MultiAgentRunAgent[]): {
  longestMs: number | null;
  totalCost: number | null;
} {
  let longestMs: number | null = null;
  let totalCost: number | null = null;
  for (const a of agents) {
    if (a.duration_ms != null) longestMs = Math.max(longestMs ?? 0, a.duration_ms);
    if (a.cost_usd != null) totalCost = (totalCost ?? 0) + a.cost_usd;
  }
  return { longestMs, totalCost };
}

/** A finding's or group's location as text: "src/a.ts:11" or "src/a.ts:11-15" (AC-21, AC-29). */
export function locationLabel(loc: { file: string; start_line: number; end_line: number }): string {
  const lines = loc.start_line === loc.end_line ? `${loc.start_line}` : `${loc.start_line}-${loc.end_line}`;
  return `${loc.file}:${lines}`;
}
