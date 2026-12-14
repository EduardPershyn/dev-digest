import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, EvalCaseDetail, EvalCaseList } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/eval.json";
import { EvalsTab } from "./EvalsTab";

/** M6 (SPEC-03) Evals tab shell — run history plus the case list, opening a case in place. */

const NOW = new Date("2026-12-10T12:00:00Z");

const AGENT: Agent = {
  id: "a1",
  name: "Security Reviewer",
  description: "",
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 3,
  skill_count: 0,
};

const SUMMARY = {
  id: "c1",
  agent_id: "a1",
  name: "stripe-key",
  source_pr: null,
  head_sha: null,
  must_find_count: 1,
  must_not_flag_count: 0,
  has_draft: false,
  created_at: "2026-12-10T10:00:00Z",
};
const LIST: EvalCaseList = { dataset_version: 2, runnable_cases: 1, cases: [SUMMARY] };
const DETAIL: EvalCaseDetail = { ...SUMMARY, diff: "diff --git a/x b/x", pr_description: null, expectations: [] };

function stub() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      const body = path === "/agents/a1/eval-cases" ? LIST : path === "/eval-cases/c1" ? DETAIL : [];
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EvalsTab", () => {
  it("AC-10: shows the run history and the cases, and opens a case in place until Back", async () => {
    stub();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="en" messages={{ eval: messages }} now={NOW} timeZone="UTC">
          <EvalsTab agent={AGENT} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );

    // Both halves of the tab are present.
    expect(screen.getByRole("heading", { name: messages.evalsTab.runs.heading })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: messages.evalsTab.casesHeading })).toBeInTheDocument();
    // The Run eval button counts the agent's runnable cases.
    expect(await screen.findByRole("button", { name: "Run eval (1)" })).toBeEnabled();

    fireEvent.click(await screen.findByRole("button", { name: "stripe-key" }));
    // Opening a case shows its diff snapshot.
    expect(await screen.findByText("diff --git a/x b/x")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: messages.evalsTab.case.back }));
    // Back closes the case view.
    expect(screen.queryByText("diff --git a/x b/x")).not.toBeInTheDocument();
  });
});
