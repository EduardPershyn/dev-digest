import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalRun } from "@devdigest/shared";
import messages from "../../../../../messages/en/eval.json";
import { EvalDashboardView } from "./EvalDashboardView";

/** M6 (SPEC-03) Eval Dashboard — the workspace's recent eval runs over the real hook and a
    stubbed fetch. The app chrome (AppShell) is outside this test. */

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const m = messages.dashboard;
const NOW = new Date("2026-12-10T12:00:00Z");

const RUN: EvalRun = {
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
    recall: 0.75,
    precision: 0.5,
    grounding_pass_rate: 0.9,
    invalid_citations: 1,
    cases_passed: 5,
    cases_scored: 8,
    cases_errored: 0,
    cases_total: 8,
  },
  cost_usd: 0.0123,
  duration_ms: 40_000,
  created_at: "2026-12-10T10:00:00Z",
  finished_at: "2026-12-10T10:01:00Z",
};

/** `count` runs one hour apart, newest = 1 hour before NOW, returned OLDEST first. */
function runsOldestFirst(count: number): EvalRun[] {
  return Array.from({ length: count }, (_, i) => ({
    ...RUN,
    id: `r${i}`,
    agent_id: `a${i % 2}`,
    agent_name: i % 2 ? "Perf Reviewer" : "Security Reviewer",
    created_at: new Date(NOW.getTime() - (count - i) * 3_600_000).toISOString(),
  }));
}

type Call = { path: string; search: string };

function stubRuns(next: () => EvalRun[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url);
      calls.push({ path: u.pathname, search: u.search });
      return new Response(JSON.stringify(next()), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ eval: messages }} now={NOW} timeZone="UTC">
        <EvalDashboardView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const bodyRows = () => screen.getAllByRole("row").slice(1);
const cellTexts = (tr: HTMLElement) => within(tr).getAllByRole("cell").map((c) => c.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("EvalDashboardView", () => {
  it("AC-31: lists the 20 most recent runs newest first with the run columns and a link to the agent's Evals tab", async () => {
    const calls = stubRuns(() => runsOldestFirst(20));
    renderView();

    await screen.findAllByRole("link", { name: "Security Reviewer" });
    // The workspace's recent runs are requested, capped at 20.
    expect(calls[0]).toEqual({ path: "/eval-runs", search: "?limit=20" });
    const rows = bodyRows();
    // All 20 runs are listed, newest first.
    expect(rows).toHaveLength(20);
    expect(within(rows[0]!).getByText("1 hour ago")).toBeInTheDocument();
    expect(within(rows[19]!).getByText("20 hours ago")).toBeInTheDocument();

    // agent, ran at, status (as text), model, agent version, dataset version, recall, precision, grounding, passed, cost
    expect(cellTexts(rows[0]!)).toEqual([
      "Perf Reviewer",
      "1 hour ago",
      "Done",
      "deepseek/deepseek-v4-flash",
      "v3",
      "v5",
      "75%",
      "50%",
      "90%",
      "5/8",
      "$0.012",
    ]);
    // The agent name opens that agent's Evals tab.
    expect(within(rows[0]!).getByRole("link", { name: "Perf Reviewer" })).toHaveAttribute("href", "/agents/a1?tab=evals");
    expect(within(rows[1]!).getByRole("link", { name: "Security Reviewer" })).toHaveAttribute("href", "/agents/a0?tab=evals");
  });

  it("AC-31: a failed run shows its status as text with the reason, and — for missing metrics and cost", async () => {
    stubRuns(() => [{ ...RUN, status: "failed", error: "No API key for openrouter", metrics: null, cost_usd: null }]);
    renderView();

    const status = await screen.findByText("Failed");
    // NFR-6: the status is a word, not a colour; the reason is on hover.
    expect(status).toHaveAttribute("title", "No API key for openrouter");
    // No metrics and an unknown cost read "—".
    expect(cellTexts(bodyRows()[0]!).slice(6)).toEqual(["—", "—", "—", "—", "—"]);
  });

  it("AC-31: with no runs it shows the noRuns text", async () => {
    stubRuns(() => []);
    renderView();

    // The empty dashboard says how to get a run.
    expect(await screen.findByText(m.noRuns)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("EC-20: a long agent name is truncated with the full name in a tooltip", async () => {
    const long = "A very long agent name that does not fit the column ".repeat(3).trim();
    stubRuns(() => [{ ...RUN, agent_name: long }]);
    renderView();

    // The full name stays available on hover.
    expect(await screen.findByRole("link", { name: long })).toHaveAttribute("title", long);
  });

  it("AC-29: refreshes every 5 s while a run is queued or running and stops once all are final", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let phase: EvalRun["status"] = "queued";
    const calls = stubRuns(() => [{ ...RUN, status: phase, metrics: phase === "done" ? RUN.metrics : null }]);
    renderView();

    expect(await screen.findByText("Queued")).toBeInTheDocument();
    // One load so far.
    expect(calls).toHaveLength(1);

    phase = "running";
    vi.advanceTimersByTime(5000);
    // 5 s later the queued run is fetched again and now runs.
    expect(await screen.findByText("Running")).toBeInTheDocument();
    expect(calls).toHaveLength(2);

    phase = "done";
    vi.advanceTimersByTime(5000);
    // Another 5 s and it is done.
    expect(await screen.findByText("Done")).toBeInTheDocument();
    expect(calls).toHaveLength(3);

    vi.advanceTimersByTime(15_000);
    await Promise.resolve();
    // Nothing is active any more: polling has stopped.
    expect(calls).toHaveLength(3);
  });
});
