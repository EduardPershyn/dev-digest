import { describe, it, expect } from "vitest";
import type { FindingGroup, MultiAgentRunAgent, RunEstimate } from "@devdigest/shared";
import {
  anyRunning,
  estimateTotals,
  formatSeconds,
  headerTotals,
  locationLabel,
  othersInGroup,
  takesFor,
  visibleGroups,
} from "./multi-agent";

/** SPEC-04 multi-agent review — pure rules shared by the picker, Configure Run and the results page. */

function agent(over: Partial<MultiAgentRunAgent> & Pick<MultiAgentRunAgent, "run_id">): MultiAgentRunAgent {
  return {
    agent_id: `agent-${over.run_id}`,
    agent_name: `Agent ${over.run_id}`,
    provider: "openai",
    model: "gpt-4.1",
    status: "done",
    error: null,
    duration_ms: 1000,
    tokens_in: 100,
    tokens_out: 10,
    cost_usd: 0.01,
    score: 80,
    verdict: "comment",
    summary: null,
    findings: [],
    ...over,
  };
}

function group(over: Partial<FindingGroup> = {}): FindingGroup {
  return {
    id: "g1",
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    title: "Hardcoded secret",
    members: [],
    conflict: false,
    ...over,
  };
}

const A = agent({ run_id: "ra", agent_id: "a", agent_name: "Security" });
const B = agent({ run_id: "rb", agent_id: "b", agent_name: "Performance" });
const C = agent({ run_id: "rc", agent_id: "c", agent_name: "Style", status: "failed", error: "no key" });

describe("estimateTotals", () => {
  const estimates: RunEstimate[] = [
    { agent_id: "a", duration_ms: 8200, cost_usd: 0.06 },
    { agent_id: "b", duration_ms: 7400, cost_usd: 0.05 },
    { agent_id: "c", duration_ms: null, cost_usd: null },
    { agent_id: "d", duration_ms: 3000, cost_usd: null },
  ];

  it("AC-9: time is the largest checked estimate and cost is the sum of the checked estimates", () => {
    const totals = estimateTotals(["a", "b"], estimates);
    // 8.2 s and 7.4 s run side by side, so the run takes as long as the slowest: 8.2 s.
    expect(totals.durationMs).toBe(8200);
    // $0.06 + $0.05 = $0.11.
    expect(totals.costUsd).toBeCloseTo(0.11, 10);
    // Every checked agent has both estimates, so the totals are complete.
    expect(totals.partial).toBe(false);
  });

  it("AC-8: an agent without a duration or cost estimate makes the totals partial", () => {
    // An agent with no done run adds nothing but marks the totals partial.
    expect(estimateTotals(["a", "c"], estimates)).toEqual({ durationMs: 8200, costUsd: 0.06, partial: true });
    // A known duration with an unknown cost is still partial.
    expect(estimateTotals(["d"], estimates)).toEqual({ durationMs: 3000, costUsd: null, partial: true });
    // An agent missing from the estimates read (or before it loads) has no estimate at all.
    expect(estimateTotals(["zz"], undefined)).toEqual({ durationMs: null, costUsd: null, partial: true });
    // Nothing checked → nothing to estimate, and nothing is missing.
    expect(estimateTotals([], estimates)).toEqual({ durationMs: null, costUsd: null, partial: false });
  });

  it("formats an estimate in seconds with one decimal", () => {
    // 8200 ms reads as 8.2 s.
    expect(formatSeconds(8200)).toBe("8.2s");
  });
});

describe("anyRunning", () => {
  it("AC-20: is true while any agent of the run is running", () => {
    // One running agent keeps the results page polling.
    expect(anyRunning({ agents: [A, { ...B, status: "running" }] })).toBe(true);
    // Every agent final (done, failed, cancelled) → polling stops.
    expect(anyRunning({ agents: [A, C, { ...B, status: "cancelled" }] })).toBe(false);
    // No data yet → nothing to poll for.
    expect(anyRunning(undefined)).toBe(false);
  });
});

describe("takesFor", () => {
  it("AC-29: gives each agent of the run its take: its finding, did not flag, or its status", () => {
    const g = group({
      members: [{ finding_id: "f1", agent_id: "a", run_id: "ra", severity: "CRITICAL", title: "Stripe key in source" }],
    });
    const takes = takesFor(g, [A, B, C, agent({ run_id: "rd", agent_id: "d", agent_name: "Docs", status: "running" })]);
    // A flagged it: its severity and original title.
    expect(takes[0]).toEqual({
      runId: "ra",
      agentName: "Security",
      label: { severity: "CRITICAL", title: "Stripe key in source" },
    });
    // B finished without flagging it.
    expect(takes[1]!.label).toBe("did_not_flag");
    // C failed, D is still running: their status, never "did not flag".
    expect(takes[2]!.label).toBe("failed");
    expect(takes[3]!.label).toBe("running");
  });

  it("AC-29: EC-14 — only agents of this run get a take", () => {
    const g = group({
      members: [{ finding_id: "f1", agent_id: "a", run_id: "ra", severity: "WARNING", title: "x" }],
    });
    // Two agents in the run → exactly two takes, whatever other agents exist.
    expect(takesFor(g, [A, B]).map((t) => t.runId)).toEqual(["ra", "rb"]);
  });
});

describe("visibleGroups", () => {
  it("AC-30: shows only conflicting groups when the toggle is on, every group when it is off", () => {
    const agree = group({ id: "agree", conflict: false });
    const disagree = group({ id: "disagree", conflict: true });
    // On: a 3-of-3 same-severity group is hidden.
    expect(visibleGroups([agree, disagree], true).map((g) => g.id)).toEqual(["disagree"]);
    // Off: the full grouped view.
    expect(visibleGroups([agree, disagree], false).map((g) => g.id)).toEqual(["agree", "disagree"]);
  });
});

describe("othersInGroup", () => {
  it("AC-28: names the other agents of a finding's group", () => {
    const g = group({
      members: [
        { finding_id: "f1", agent_id: "a", run_id: "ra", severity: "WARNING", title: "x" },
        { finding_id: "f2", agent_id: "b", run_id: "rb", severity: "WARNING", title: "x" },
      ],
    });
    const lone = group({
      id: "g2",
      members: [{ finding_id: "f3", agent_id: "a", run_id: "ra", severity: "SUGGESTION", title: "y" }],
    });
    // A 2-agent group: each finding names the other agent.
    expect(othersInGroup("f1", [g, lone], [A, B])).toEqual(["Performance"]);
    expect(othersInGroup("f2", [g, lone], [A, B])).toEqual(["Security"]);
    // A single-finding group has no other agents, so no chip.
    expect(othersInGroup("f3", [g, lone], [A, B])).toEqual([]);
    // EC-4: a deleted agent has no name (null), shown as "Unknown agent" by the caller.
    expect(othersInGroup("f1", [g], [A, { ...B, agent_id: null, agent_name: null }])).toEqual([null]);
  });
});

describe("headerTotals", () => {
  it("AC-21: G-9 — reports the longest agent duration and the total cost of the known values", () => {
    const totals = headerTotals([
      { ...A, duration_ms: 8200, cost_usd: 0.06 },
      { ...B, duration_ms: 7400, cost_usd: 0.05 },
      { ...C, duration_ms: null, cost_usd: null },
    ]);
    // The header's time is the longest agent's duration, not the sum.
    expect(totals.longestMs).toBe(8200);
    // The cost is the sum of every agent's known cost.
    expect(totals.totalCost).toBeCloseTo(0.11, 10);
    // Nothing known yet (all running) → no values.
    expect(headerTotals([{ ...A, status: "running", duration_ms: null, cost_usd: null }])).toEqual({
      longestMs: null,
      totalCost: null,
    });
  });
});

describe("locationLabel", () => {
  it("AC-21: shows file:line, or file:start-end for a range", () => {
    // A single line reads file:line.
    expect(locationLabel({ file: "src/a.ts", start_line: 11, end_line: 11 })).toBe("src/a.ts:11");
    // A range reads file:start-end.
    expect(locationLabel({ file: "src/a.ts", start_line: 11, end_line: 15 })).toBe("src/a.ts:11-15");
  });
});
