import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalCaseList, EvalRun } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/eval.json";
import { RunHistory } from "./RunHistory";

/** M6 (SPEC-03) Evals tab — Run eval, run history, selection for Compare and polling,
    over a stubbed fetch. */

const m = messages.evalsTab.runs;
const NOW = new Date("2026-12-10T12:00:00Z");

const DONE: EvalRun = {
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
    precision: 2 / 3,
    grounding_pass_rate: 0.9,
    invalid_citations: 2,
    cases_passed: 5,
    cases_scored: 7,
    cases_errored: 1,
    cases_total: 8,
  },
  cost_usd: 0.0123,
  duration_ms: 40_000,
  created_at: "2026-12-10T10:00:00Z",
  finished_at: "2026-12-10T10:01:00Z",
};

const FAILED: EvalRun = {
  ...DONE,
  id: "r0",
  status: "failed",
  error: "No API key for openrouter",
  agent_version: 2,
  dataset_version: 4,
  metrics: null,
  cost_usd: null,
  created_at: "2026-12-09T12:00:00Z",
};

const RUNNING: EvalRun = { ...DONE, id: "r2", status: "running", metrics: null, cost_usd: null, created_at: "2026-12-10T11:59:00Z" };

const CASES = (runnable: number): EvalCaseList => ({ dataset_version: 5, runnable_cases: runnable, cases: [] });

type Call = { method: string; path: string };

function stubApi(opts: { runnable: number; runs: () => EvalRun[]; post?: { status: number; body: unknown } }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = new URL(url).pathname;
      calls.push({ method, path });
      const body =
        method === "POST"
          ? opts.post?.body
          : path === "/agents/a1/eval-cases"
            ? CASES(opts.runnable)
            : opts.runs();
      return new Response(JSON.stringify(body), {
        status: method === "POST" ? (opts.post?.status ?? 202) : 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

function renderHistory() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ eval: messages }} now={NOW} timeZone="UTC">
        <RunHistory agentId="a1" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const runGets = (calls: Call[]) => calls.filter((c) => c.method === "GET" && c.path === "/agents/a1/eval-runs").length;
const rowAt = (when: string) => screen.getByRole("checkbox", { name: `Select the run from ${when}` }).closest("tr")!;
const cellTexts = (tr: HTMLElement) => within(tr).getAllByRole("cell").map((c) => c.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("RunHistory", () => {
  it("AC-19: with no runnable case, Run eval is disabled and says why", async () => {
    const calls = stubApi({ runnable: 0, runs: () => [] });
    renderHistory();

    // Nothing to run: once the dataset is loaded the reason is given…
    expect(await screen.findByText(m.noRunnable)).toBeInTheDocument();
    const run = screen.getByRole("button", { name: "Run eval (0)" });
    // …and the button is disabled and described by it.
    expect(run).toBeDisabled();
    expect(run).toHaveAccessibleDescription(m.noRunnable);
    // With no runs yet, the history says so.
    expect(screen.getByText(m.empty)).toBeInTheDocument();
    // No run was requested.
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("AC-19: Run eval shows how many cases it will run (NFR-1) and starts a run", async () => {
    const calls = stubApi({ runnable: 3, runs: () => [], post: { status: 202, body: { ...RUNNING, status: "queued" } } });
    renderHistory();

    const run = await screen.findByRole("button", { name: "Run eval (3)" });
    // Three runnable cases: the button is enabled and states the count.
    expect(run).toBeEnabled();
    fireEvent.click(run);

    // A click starts one run for this agent.
    await waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.path === "/agents/a1/eval-runs")).toHaveLength(1));
  });

  it("AC-19: a refused start (409 while a run is active) is shown inline", async () => {
    stubApi({
      runnable: 3,
      runs: () => [],
      post: { status: 409, body: { error: { code: "conflict", message: "An eval run is already in progress" } } },
    });
    renderHistory();

    fireEvent.click(await screen.findByRole("button", { name: "Run eval (3)" }));
    // The server's reason is shown next to the button.
    expect(await screen.findByRole("alert")).toHaveTextContent("An eval run is already in progress");
  });

  it("AC-27: lists runs newest first with status, model, versions, metrics, passed cases, errored count and cost", async () => {
    // The API order is deliberately oldest first; the view shows the newest first.
    stubApi({ runnable: 3, runs: () => [FAILED, DONE] });
    renderHistory();

    await screen.findByText("Done");
    const rows = screen.getAllByRole("row").slice(1);
    // Newest first: the done run (2 hours ago) precedes the failed one (yesterday).
    expect(within(rows[0]!).getByText("Done")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Failed")).toBeInTheDocument();

    // ran at, status, model, agent version, dataset version, recall, precision, grounding + invalid, passed + errored, cost
    expect(cellTexts(rowAt("2 hours ago")).slice(1)).toEqual([
      "2 hours ago",
      "Done",
      "deepseek/deepseek-v4-flash",
      "v3",
      "v5",
      "75%",
      "67%",
      "90% · 2 invalid",
      "5/8 · 1 errored",
      "$0.012",
    ]);
    // A failed run has no metrics or cost ("—"); its status is text and its reason a tooltip.
    expect(cellTexts(rowAt("1 day ago")).slice(1)).toEqual([
      "1 day ago",
      "Failed",
      "deepseek/deepseek-v4-flash",
      "v2",
      "v4",
      "—",
      "—",
      "—",
      "—",
      "—",
    ]);
    expect(within(rowAt("1 day ago")).getByText("Failed")).toHaveAttribute("title", "No API key for openrouter");
  });

  it("AC-28: selecting exactly two runs enables Compare, which shows them side by side", async () => {
    stubApi({ runnable: 3, runs: () => [DONE, FAILED, { ...DONE, id: "r3", created_at: "2026-12-10T11:00:00Z" }] });
    renderHistory();

    const first = await screen.findByRole("checkbox", { name: "Select the run from 2 hours ago" });
    const compare = screen.getByRole("button", { name: m.compare });
    // Compare needs exactly two runs.
    expect(compare).toBeDisabled();
    fireEvent.click(first);
    expect(compare).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select the run from 1 hour ago" }));
    expect(compare).toBeEnabled();
    // A third run cannot be added to the pair.
    expect(screen.getByRole("checkbox", { name: "Select the run from 1 day ago" })).toBeDisabled();

    fireEvent.click(compare);
    // The comparison of the two selected runs opens.
    expect(screen.getByRole("region", { name: messages.evalsTab.compare.title })).toBeInTheDocument();
  });

  it("AC-29: a running run is refetched every 5 s and polling stops once it is done", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let finished = false;
    const calls = stubApi({ runnable: 3, runs: () => [finished ? { ...RUNNING, status: "done", metrics: DONE.metrics } : RUNNING] });
    renderHistory();

    // NFR-6: the status is a text label.
    expect(await screen.findByText("Running")).toBeInTheDocument();
    // While it runs, a new run cannot be started.
    expect(screen.getByRole("button", { name: messages.dashboard.running })).toBeDisabled();
    expect(runGets(calls)).toBe(1);

    finished = true;
    vi.advanceTimersByTime(5000);
    // After 5 s the history is fetched again and shows the run done.
    expect(await screen.findByText("Done")).toBeInTheDocument();
    expect(runGets(calls)).toBe(2);

    vi.advanceTimersByTime(15_000);
    await Promise.resolve();
    // No run is active any more, so polling has stopped.
    expect(runGets(calls)).toBe(2);
  });
});
