import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { EvalRun } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/eval.json";
import { RunCompare } from "./RunCompare";

/** M6 (SPEC-03) Evals tab — two runs side by side with older → newer deltas. */

const m = messages.evalsTab.compare;
const NOW = new Date("2026-12-10T12:00:00Z");

const BASE: EvalRun = {
  id: "r1",
  agent_id: "a1",
  agent_name: "Security Reviewer",
  status: "done",
  error: null,
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  agent_version: 3,
  dataset_version: 5,
  snapshot_hash: "h1",
  case_count: 8,
  metrics: {
    recall: 0.5,
    precision: 0.8,
    grounding_pass_rate: 0.9,
    invalid_citations: 1,
    cases_passed: 4,
    cases_scored: 8,
    cases_errored: 0,
    cases_total: 8,
  },
  cost_usd: 0.012,
  duration_ms: 40_000,
  created_at: "2026-12-09T12:00:00Z",
  finished_at: "2026-12-09T12:01:00Z",
};

const NEWER: EvalRun = {
  ...BASE,
  id: "r2",
  model: "openai/gpt-4.1",
  agent_version: 4,
  metrics: { ...BASE.metrics!, recall: 0.75, precision: 0.6, invalid_citations: 3, cases_passed: 6 },
  cost_usd: 0.034,
  created_at: "2026-12-10T11:00:00Z",
};

function renderCompare(a: EvalRun, b: EvalRun, onClose = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={{ eval: messages }} now={NOW} timeZone="UTC">
      <RunCompare runs={[a, b]} onClose={onClose} />
    </NextIntlClientProvider>,
  );
  return onClose;
}

const row = (label: string) => screen.getByRole("rowheader", { name: label }).closest("tr")!;
const cells = (label: string) => within(row(label)).getAllByRole("cell").map((c) => c.textContent);

afterEach(cleanup);

describe("RunCompare", () => {
  it("AC-28: shows both runs side by side, older first, with each metric's change", () => {
    // Passed newer-first on purpose: the view orders by created_at.
    const onClose = renderCompare(NEWER, BASE);

    // The older run is the left column, the newer the right.
    expect(screen.getByRole("columnheader", { name: "Older · 1 day ago" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Newer · 1 hour ago" })).toBeInTheDocument();
    // Model, agent version, dataset version and cost of each run.
    expect(cells(m.rows.model)).toEqual(["deepseek/deepseek-v4-flash", "openai/gpt-4.1", ""]);
    expect(cells(m.rows.agentVersion)).toEqual(["v3", "v4", ""]);
    expect(cells(m.rows.datasetVersion)).toEqual(["v5", "v5", ""]);
    expect(cells(m.rows.cost)).toEqual(["$0.012", "$0.034", ""]);
    // Recall rose 50% → 75% (+25 pp); precision fell 80% → 60% (−20 pp); grounding unchanged.
    expect(cells(m.rows.recall)).toEqual(["50%", "75%", "+25 pp"]);
    expect(cells(m.rows.precision)).toEqual(["80%", "60%", "−20 pp"]);
    expect(cells(m.rows.grounding)).toEqual(["90%", "90%", "±0 pp"]);
    // Counts change by whole numbers.
    expect(cells(m.rows.invalidCitations)).toEqual(["1", "3", "+2"]);
    expect(cells(m.rows.passed)).toEqual(["4/8", "6/8", "+2"]);
    // Same dataset: no notice.
    expect(screen.queryByText(/different datasets/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: m.close }));
    // Close hands control back to the history.
    expect(onClose).toHaveBeenCalled();
  });

  it("AC-28: states that the datasets differ when the dataset versions differ, and shows — for a missing metric", () => {
    renderCompare(BASE, {
      ...NEWER,
      dataset_version: 6,
      metrics: { ...NEWER.metrics!, recall: null },
    });

    // EC-17: comparing across dataset versions is flagged.
    expect(
      screen.getByText("The two runs used different datasets (v5 and v6), so their metrics are not directly comparable."),
    ).toBeInTheDocument();
    // A null metric reads "—" and has no delta.
    expect(cells(m.rows.recall)).toEqual(["50%", "—", "—"]);
  });
});
