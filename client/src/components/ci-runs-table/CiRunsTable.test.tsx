import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { CiRun } from "@devdigest/shared";
import messages from "../../../messages/en/ci.json";
import { CiRunsTable } from "./CiRunsTable";

/** SPEC-04 — the CI runs table shared by the agent CI tab and the CI Runs page. */

const m = messages.runs;

function run(over: Partial<CiRun>): CiRun {
  return {
    id: "r1",
    github_run_id: 1001,
    ci_installation_id: "ci1",
    agent_id: "ag1",
    agent_name: "Security Reviewer",
    repo: "acme/shop",
    pr_number: 42,
    pr_id: null,
    status: "succeeded",
    reason: null,
    findings_count: 3,
    blockers: 0,
    cost_usd: 0.0123,
    duration_ms: 185_000,
    github_url: "https://github.com/acme/shop/actions/runs/1001",
    artifact_agent: "Security Reviewer",
    agent_mismatch: false,
    ran_at: "2026-12-15T10:00:00Z",
    ...over,
  };
}

function renderTable(runs: CiRun[]) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ci: messages }}>
      <CiRunsTable runs={runs} />
    </NextIntlClientProvider>,
  );
}

const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

afterEach(cleanup);

describe("CiRunsTable", () => {
  it("shows each run's columns as text, with a link only to GitHub", () => {
    renderTable([
      run({}),
      run({
        id: "r2",
        github_run_id: 1002,
        agent_id: null,
        agent_name: null,
        repo: "acme/api",
        pr_number: 7,
        status: "failed",
        reason: "runner error, no result",
        findings_count: null,
        blockers: null,
        cost_usd: null,
        duration_ms: null,
        github_url: "javascript:alert(1)",
        artifact_agent: null,
        ran_at: "2026-12-15T09:00:00Z",
      }),
      run({
        id: "r3",
        github_run_id: 1003,
        repo: "acme/web",
        pr_number: null,
        status: "no_findings",
        findings_count: 0,
        cost_usd: 0,
        artifact_agent: "Old Name",
        agent_mismatch: true,
        ran_at: "2026-12-15T08:00:00Z",
      }),
    ]);

    // The header names every column of AC-26.
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      m.table.repo,
      m.table.pr,
      m.table.agent,
      m.table.status,
      m.table.findings,
      m.table.cost,
      m.table.duration,
      m.table.run,
    ]);

    const ok = rowOf("acme/shop");
    // A finished run shows PR, agent, status as text, findings, cost and duration.
    expect(within(ok).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "acme/shop",
      "#42",
      "Security Reviewer",
      m.status.succeeded,
      "3",
      "$0.012",
      "3m 05s",
      m.openRun,
    ]);
    // Its GitHub run is linked.
    expect(within(ok).getByRole("link", { name: m.openRun })).toHaveAttribute(
      "href",
      "https://github.com/acme/shop/actions/runs/1001",
    );

    const failed = rowOf("acme/api");
    // A run of a deleted agent says so (EC-11); the status carries its reason.
    expect(failed).toHaveTextContent(m.deletedAgent);
    expect(failed).toHaveTextContent(`${m.status.failed}runner error, no result`);
    // Unknown findings, cost (EC-12) and duration show a dash.
    const cells = within(failed).getAllByRole("cell").map((c) => c.textContent);
    expect(cells.slice(4, 7)).toEqual(["—", "—", "—"]);
    // A URL that is not https://github.com/ gets no link.
    expect(within(failed).queryByRole("link")).not.toBeInTheDocument();
    expect(failed).toHaveTextContent(m.noLink);

    const mismatch = rowOf("acme/web");
    // The run stays attributed to the installation's agent and notes what the artifact reported (AC-31).
    expect(mismatch).toHaveTextContent(`Security Reviewer${m.mismatch.replace("{agent}", "Old Name")}`);
    // "No findings" is its own status text; a known zero cost is $0.00, not a dash.
    expect(mismatch).toHaveTextContent(m.status.noFindings);
    expect(within(mismatch).getAllByRole("cell")[5]).toHaveTextContent("$0.00");
    // A run without a PR shows a dash for it.
    expect(within(mismatch).getAllByRole("cell")[1]).toHaveTextContent("—");
  });

  it("lists runs newest first whatever order they arrive in", () => {
    renderTable([
      run({ id: "old", repo: "acme/old", ran_at: "2026-12-13T10:00:00Z" }),
      run({ id: "new", repo: "acme/new", ran_at: "2026-12-15T10:00:00Z" }),
      run({ id: "mid", repo: "acme/mid", ran_at: "2026-12-14T10:00:00Z" }),
    ]);

    const repos = screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0]!.textContent);
    // The most recent run comes first.
    expect(repos).toEqual(["acme/new", "acme/mid", "acme/old"]);
  });
});
