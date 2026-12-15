import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CiRun, CiRunList } from "@devdigest/shared";
import messages from "../../../../../messages/en/ci.json";
import { CiRunsView } from "./CiRunsView";

/** SPEC-04 — the CI Runs page over the real hook and a stubbed fetch. The app chrome
    (AppShell) is outside this test. */

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const m = messages.runs;

function ciRun(over: Partial<CiRun>): CiRun {
  return {
    id: "r1",
    github_run_id: 1001,
    ci_installation_id: "ci1",
    agent_id: "ag1",
    agent_name: "Security Reviewer",
    repo: "acme/shop",
    pr_number: 42,
    pr_id: "pr42",
    status: "failed",
    reason: null,
    findings_count: 2,
    blockers: 1,
    cost_usd: 0.0123,
    duration_ms: 95_000,
    github_url: "https://github.com/acme/shop/actions/runs/1001",
    artifact_agent: "Security Reviewer",
    agent_mismatch: false,
    ran_at: "2026-12-15T10:00:00Z",
    ...over,
  };
}

/** Each GET /ci/runs answers with the next list (the last one repeats). */
function stubFetch(...lists: CiRunList[]) {
  const gets: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname !== "/ci/runs") return new Response("{}", { status: 404 });
      gets.push(u.pathname + u.search);
      return Response.json(lists[Math.min(gets.length, lists.length) - 1]);
    }),
  );
  return gets;
}

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ ci: messages }}>
        <CiRunsView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CiRunsView", () => {
  it("AC-26: lists the workspace's CI runs newest first with every column, status as text and the GitHub link", async () => {
    stubFetch({
      runs: [
        ciRun({ id: "old", github_run_id: 1000, repo: "acme/api", pr_number: 7, status: "succeeded", ran_at: "2026-12-14T10:00:00Z" }),
        ciRun({}),
      ],
      degraded: null,
    });
    renderView();

    const table = await screen.findByRole("table");
    // The page has its title and every column of AC-26.
    expect(screen.getByRole("heading", { name: m.title })).toBeInTheDocument();
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      m.table.repo,
      m.table.pr,
      m.table.agent,
      m.table.status,
      m.table.findings,
      m.table.cost,
      m.table.duration,
      m.table.run,
    ]);
    const [first, second] = within(table).getAllByRole("row").slice(1);
    // The newest run is first, with repository, PR, agent, status text, findings, cost and duration.
    expect(within(first!).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "acme/shop",
      "#42",
      "Security Reviewer",
      m.status.failed,
      "21 blocking", // 2 findings, 1 of them blocking
      "$0.012",
      "1m 35s",
      m.openRun,
    ]);
    // Its link opens the GitHub Actions run.
    expect(within(first!).getByRole("link", { name: m.openRun })).toHaveAttribute(
      "href",
      "https://github.com/acme/shop/actions/runs/1001",
    );
    // The older run follows, its status written as text too.
    expect(second).toHaveTextContent("acme/api");
    expect(second).toHaveTextContent(m.status.succeeded);
  });

  it("AC-26: with no CI run, the empty state points to Add to CI on the agents page", async () => {
    stubFetch({ runs: [], degraded: null });
    renderView();

    // The empty state explains there are no runs yet.
    expect(await screen.findByText(m.emptyTitle)).toBeInTheDocument();
    // It links to the agents page, where Add to CI lives.
    expect(screen.getByRole("link", { name: m.emptyCta })).toHaveAttribute("href", "/agents");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("AC-32: when GitHub can't be read, a banner gives the reason above the stored runs", async () => {
    stubFetch({ runs: [ciRun({})], degraded: "GitHub rate limit exceeded" });
    renderView();

    // The banner holds the reason.
    expect(await screen.findByRole("status")).toHaveTextContent(
      m.degraded.replace("{reason}", "GitHub rate limit exceeded"),
    );
    // The runs already stored are still listed.
    expect(within(screen.getByRole("table")).getByText("acme/shop")).toBeInTheDocument();
  });

  it("Refresh fetches the runs again and shows the new ones", async () => {
    const gets = stubFetch(
      { runs: [], degraded: null },
      { runs: [ciRun({ repo: "acme/fresh" })], degraded: null },
    );
    renderView();
    await screen.findByText(m.emptyTitle);

    fireEvent.click(screen.getByRole("button", { name: m.refresh }));

    // A second request goes to the runs route (the server ingests new runs on it).
    await waitFor(() => expect(gets).toEqual(["/ci/runs", "/ci/runs"]));
    // The new run replaces the empty state.
    expect(await screen.findByText("acme/fresh")).toBeInTheDocument();
  });
});
