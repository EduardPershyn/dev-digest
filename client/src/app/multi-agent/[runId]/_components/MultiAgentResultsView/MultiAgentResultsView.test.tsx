import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MultiAgentRun } from "@devdigest/shared";
import messages from "../../../../../../messages/en/runs.json";
import prReview from "../../../../../../messages/en/prReview.json";
import evalMessages from "../../../../../../messages/en/eval.json";
import { finding, PERF, RUN, SECURITY, STYLE } from "./fixtures";
import { MultiAgentResultsView } from "./MultiAgentResultsView";

/** SPEC-04 results page over the real hooks and a stubbed fetch. The app chrome (AppShell) is
    outside this test; the trace drawer is the real, shared RunTraceDrawer. */

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const r = messages.multiAgent.results;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Serves the results read with `run` (or a 404 envelope when null); traces are not written yet. */
function stubApi(run: MultiAgentRun | null) {
  const fetchMock = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    if (path === "/multi-agent/runs/mar-1") {
      return run ? json(run) : json({ error: { code: "not_found", message: "Multi-agent run not found" } }, 404);
    }
    return json({ error: { code: "not_found", message: "no trace" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const runReads = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === "/multi-agent/runs/mar-1").length;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ runs: messages, prReview, eval: evalMessages }}>
        <MultiAgentResultsView runId="mar-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const header = () => screen.findByRole("heading", { level: 1, name: "PR #482 · Add rate limiting" });

describe("MultiAgentResultsView", () => {
  it("AC-19: an unknown run (404) shows a not-found state", async () => {
    stubApi(null);
    renderView();
    // The read's 404 becomes the not-found state, with a way back to Configure Run.
    expect(await screen.findByText(r.notFound.title)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: r.notFound.cta })).toHaveAttribute("href", "/multi-agent");
  });

  it("AC-20: refreshes every 2 s while an agent is running, and not once every agent is final", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const running = stubApi({ ...RUN, agents: [SECURITY, { ...PERF, status: "running", findings: [] }] });
    renderView();
    await header();
    // The first read happened on mount.
    expect(runReads(running)).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    // A running agent → one more read after 2 s.
    await waitFor(() => expect(runReads(running)).toBe(2));
    cleanup();

    const done = stubApi(RUN);
    renderView();
    await header();
    await vi.advanceTimersByTimeAsync(6000);
    // Every agent final (done / failed) → no further reads.
    expect(runReads(done)).toBe(1);
  });

  it("AC-21: Columns mode under a header with the PR, the agent count, parallel, the longest duration and the total cost", async () => {
    stubApi(RUN);
    renderView();
    await header();
    // 3 agents, "parallel", the longest agent (8.2 s) and the summed cost ($0.06 + $0.05).
    expect(screen.getByText("3 agents · parallel · 8.2s · $0.110")).toBeInTheDocument();
    // Columns is the default mode: one column per agent run.
    expect(screen.getByRole("button", { name: r.view.columns })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("region")).toHaveLength(3);
    // NFR-3: status is text in each column.
    expect(within(screen.getByRole("region", { name: "Style" })).getByText("failed")).toBeInTheDocument();
    // The disagreement section sits under the results.
    expect(screen.getByRole("heading", { name: r.conflicts.title })).toBeInTheDocument();
  });

  it("AC-32: View trace in either mode opens the shared trace drawer for that agent's run", async () => {
    const fetchMock = stubApi(RUN);
    renderView();
    await header();

    fireEvent.click(within(screen.getByRole("region", { name: "Security" })).getByRole("button", { name: r.viewTrace }));
    const drawer = await screen.findByRole("dialog");
    // The drawer is titled with the agent and the PR number, and loads that run's trace.
    expect(drawer).toHaveTextContent("Agent run · Security");
    expect(drawer).toHaveTextContent("PR #482");
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => new URL(url).pathname === "/runs/run-s/trace")).toBe(true),
    );
    fireEvent.click(within(drawer).getByRole("button", { name: /close/i }));
    // Closing the drawer removes it.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: r.view.tabs }));
    // NFR-3: the switch is a pair of labelled buttons; Tabs is now pressed.
    expect(screen.getByRole("button", { name: r.view.tabs })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /^Performance/ }));
    fireEvent.click(screen.getByRole("button", { name: r.viewTrace }));
    // In Tabs mode, the drawer opens for the open tab's run.
    expect(await screen.findByRole("dialog")).toHaveTextContent("Agent run · Performance");
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => new URL(url).pathname === "/runs/run-p/trace")).toBe(true),
    );
  });

  it("Untrusted: a <script> finding title renders as text in the column, the tab and the disagreement row", async () => {
    const evil = "<script>alert(1)</script>";
    const f = finding({ id: "f-x", title: evil, file: "src/x.ts", start_line: 3, end_line: 3, severity: "CRITICAL" });
    stubApi({
      ...RUN,
      pr_title: "<img src=x onerror=alert(1)>",
      agents: [{ ...SECURITY, findings: [f] }, { ...PERF, findings: [] }, STYLE],
      groups: [
        {
          id: f.id,
          file: f.file,
          start_line: 3,
          end_line: 3,
          title: evil,
          members: [{ finding_id: f.id, agent_id: "agent-s", run_id: "run-s", severity: "CRITICAL", title: evil }],
          conflict: true,
        },
      ],
    });
    renderView();
    // The PR title from GitHub is text in the header.
    expect(await screen.findByRole("heading", { level: 1, name: "PR #482 · <img src=x onerror=alert(1)>" })).toBeInTheDocument();
    // Column entry, disagreement row title and Security's take: the literal text.
    expect(screen.getAllByText(evil).length).toBeGreaterThanOrEqual(3);

    fireEvent.click(screen.getByRole("button", { name: r.view.tabs }));
    // The tab's finding card shows it as text too.
    expect(screen.getAllByText(evil).length).toBeGreaterThanOrEqual(3);
    // Nothing was injected as markup.
    expect(document.querySelector("script, img")).toBeNull();
  });
});
