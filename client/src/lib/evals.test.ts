import { describe, it, expect } from "vitest";
import {
  anyActive,
  canTurnIntoCase,
  evalsTabHref,
  formatCountDelta,
  formatMetric,
  formatPointDelta,
  isActive,
  metricDelta,
  newestFirst,
  orderPair,
} from "./evals";

/** M6 eval pipeline — pure rules shared by the finding dialog, the Evals tab and the dashboard. */

const JUDGED = { accepted_at: null, dismissed_at: null };

describe("canTurnIntoCase (AC-1)", () => {
  it.each([
    ["accepted, with agent", { ...JUDGED, accepted_at: "2026-12-10T10:00:00Z" }, "a1", true],
    ["dismissed, with agent", { ...JUDGED, dismissed_at: "2026-12-10T10:00:00Z" }, "a1", true],
    ["open, with agent", JUDGED, "a1", false],
    ["accepted, agent-less review", { ...JUDGED, accepted_at: "2026-12-10T10:00:00Z" }, null, false],
    ["dismissed, agent unknown", { ...JUDGED, dismissed_at: "2026-12-10T10:00:00Z" }, undefined, false],
  ])("%s", (_label, finding, agentId, expected) => {
    // Only a judged finding of an agent's review can become an eval case.
    expect(canTurnIntoCase(finding, agentId)).toBe(expected);
  });
});

describe("formatMetric (AC-24)", () => {
  it("shows a ratio as a whole percentage and a null metric as an em dash", () => {
    // A metric with a zero denominator is null and reads "—".
    expect(formatMetric(null)).toBe("—");
    expect(formatMetric(undefined)).toBe("—");
    // 0..1 ratios read as rounded percentages.
    expect(formatMetric(0)).toBe("0%");
    expect(formatMetric(0.8)).toBe("80%");
    expect(formatMetric(2 / 3)).toBe("67%");
    expect(formatMetric(1)).toBe("100%");
  });
});

describe("metricDelta (AC-28)", () => {
  it("is newer minus older, or null when either side has no value", () => {
    // Recall went from 0.5 to 0.75: +0.25.
    expect(metricDelta(0.5, 0.75)).toBeCloseTo(0.25);
    // A drop is negative.
    expect(metricDelta(0.8, 0.6)).toBeCloseTo(-0.2);
    // No delta can be computed against a "—" metric.
    expect(metricDelta(null, 0.5)).toBeNull();
    expect(metricDelta(0.5, null)).toBeNull();
  });
});

describe("formatPointDelta / formatCountDelta (AC-28)", () => {
  it("signs a change in percentage points or counts, and shows no change as ±0", () => {
    // A recall gain of 0.25 reads as +25 percentage points.
    expect(formatPointDelta(0.25)).toBe("+25 pp");
    // A precision loss of 0.2 reads as −20 pp.
    expect(formatPointDelta(-0.2)).toBe("−20 pp");
    // Equal metrics show no change; an unknown delta is "—".
    expect(formatPointDelta(0)).toBe("±0 pp");
    expect(formatPointDelta(null)).toBe("—");
    // Counts (invalid citations, passed cases) change by whole numbers.
    expect(formatCountDelta(1, 3)).toBe("+2");
    expect(formatCountDelta(3, 2)).toBe("−1");
    expect(formatCountDelta(4, 4)).toBe("±0");
  });
});

describe("newestFirst (AC-27)", () => {
  it("orders runs by created_at, latest first, without mutating the input", () => {
    const runs = [
      { id: "old", created_at: "2026-12-08T10:00:00Z" },
      { id: "new", created_at: "2026-12-10T10:00:00Z" },
      { id: "mid", created_at: "2026-12-09T10:00:00Z" },
    ];
    // History reads from the latest run down.
    expect(newestFirst(runs).map((r) => r.id)).toEqual(["new", "mid", "old"]);
    // The caller's array keeps its order.
    expect(runs[0]!.id).toBe("old");
  });
});

describe("orderPair (AC-28)", () => {
  it("returns the two runs as older and newer by created_at, whatever the argument order", () => {
    const a = { id: "a", created_at: "2026-12-09T10:00:00Z" };
    const b = { id: "b", created_at: "2026-12-10T10:00:00Z" };
    // The earlier run is the baseline of the comparison.
    expect(orderPair(a, b)).toEqual({ older: a, newer: b });
    expect(orderPair(b, a)).toEqual({ older: a, newer: b });
  });
});

describe("isActive / anyActive (AC-29)", () => {
  it("treats queued and running as active, done and failed as final", () => {
    // Queued and running runs are still polled.
    expect(isActive("queued")).toBe(true);
    expect(isActive("running")).toBe(true);
    // Done and failed runs are final.
    expect(isActive("done")).toBe(false);
    expect(isActive("failed")).toBe(false);
    // A list is active while any of its runs is.
    expect(anyActive([{ status: "done" }, { status: "running" }])).toBe(true);
    expect(anyActive([{ status: "done" }, { status: "failed" }])).toBe(false);
    expect(anyActive(undefined)).toBe(false);
  });
});

describe("evalsTabHref (G-7)", () => {
  it("links to the agent editor's Evals tab", () => {
    // The saved dialog and the dashboard both open this tab.
    expect(evalsTabHref("a1")).toBe("/agents/a1?tab=evals");
  });
});
