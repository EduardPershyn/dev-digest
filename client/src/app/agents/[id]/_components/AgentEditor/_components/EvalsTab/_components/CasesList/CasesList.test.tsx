import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalCaseList, EvalCaseSummary } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/eval.json";
import { CasesList } from "./CasesList";

/** M6 (SPEC-03) Evals tab — the agent's case list over a stubbed fetch. */

const m = messages.evalsTab;

const CASE: EvalCaseSummary = {
  id: "c1",
  agent_id: "a1",
  name: "acme/shop#482@abc1234",
  source_pr: { id: "pr1", number: 482, repo_full_name: "acme/shop" },
  head_sha: "abc1234",
  must_find_count: 2,
  must_not_flag_count: 1,
  has_draft: true,
  created_at: "2026-12-10T10:00:00Z",
};

const LONG_NAME = "a-very-long-case-name-".repeat(8);

function stubCases(list: EvalCaseList) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(list), { status: 200, headers: { "content-type": "application/json" } })),
  );
}

function renderList(onOpen = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ eval: messages }}>
        <CasesList agentId="a1" openCaseId={null} onOpen={onOpen} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onOpen;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CasesList", () => {
  it("AC-9: lists each case with source PR, confirmed counts, a Draft label and the dataset version", async () => {
    stubCases({
      dataset_version: 7,
      runnable_cases: 2,
      cases: [
        CASE,
        { ...CASE, id: "c2", name: LONG_NAME, source_pr: null, head_sha: null, must_find_count: 0, must_not_flag_count: 3, has_draft: false },
      ],
    });
    const onOpen = renderList();

    const first = (await screen.findByRole("button", { name: CASE.name })).closest("tr")!;
    // The dataset version heads the list.
    expect(screen.getByText("Dataset v7")).toBeInTheDocument();
    // Source PR and the confirmed must_find / must_not_flag counts.
    expect(within(first).getByText("acme/shop#482")).toBeInTheDocument();
    expect(within(first).getByText("2")).toBeInTheDocument();
    expect(within(first).getByText("1")).toBeInTheDocument();
    // A case with a draft expectation is labelled Draft.
    expect(within(first).getByText(m.draft)).toBeInTheDocument();

    const second = screen.getByRole("button", { name: LONG_NAME }).closest("tr")!;
    // A seeded case has no PR and no draft.
    expect(within(second).getByText(m.sourceSeed)).toBeInTheDocument();
    expect(within(second).queryByText(m.draft)).not.toBeInTheDocument();
    // EC-20: a long name keeps its full text in a tooltip.
    expect(screen.getByRole("button", { name: LONG_NAME })).toHaveAttribute("title", LONG_NAME);

    fireEvent.click(screen.getByRole("button", { name: CASE.name }));
    // Clicking a case opens it.
    expect(onOpen).toHaveBeenCalledWith("c1");
  });

  it("AC-9: a source PR deleted after conversion reads as deleted", async () => {
    stubCases({ dataset_version: 1, runnable_cases: 1, cases: [{ ...CASE, source_pr: { ...CASE.source_pr!, id: null } }] });
    renderList();

    const row = (await screen.findByRole("button", { name: CASE.name })).closest("tr")!;
    // EC-7: the case keeps its PR number, and the link shows it was deleted.
    expect(within(row).getByText(`acme/shop#482 (${m.sourceDeleted})`)).toBeInTheDocument();
  });

  it("AC-9: with no cases it shows the emptyCases text", async () => {
    stubCases({ dataset_version: 0, runnable_cases: 0, cases: [] });
    renderList();

    // The empty state explains how cases are made.
    expect(await screen.findByText(m.emptyCases)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
