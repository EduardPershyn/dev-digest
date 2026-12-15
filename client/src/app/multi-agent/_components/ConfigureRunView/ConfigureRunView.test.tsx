import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, PrMeta, Repo, ReviewRunResponse, RunEstimates } from "@devdigest/shared";
import messages from "../../../../../messages/en/runs.json";
import { RepoProvider } from "@/lib/repo-context";
import { ConfigureRunView } from "./ConfigureRunView";

/** SPEC-04 Configure Run page over the real hooks, repo context and a stubbed fetch. The app
    chrome (AppShell) is outside this test. */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/multi-agent",
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const m = messages.multiAgent.configure;
const SECURITY = "11111111-1111-4111-8111-111111111111";
const PERF = "22222222-2222-4222-8222-222222222222";
const STYLE = "33333333-3333-4333-8333-333333333333";

function agent(id: string, name: string, enabled: boolean): Agent {
  return {
    id,
    name,
    description: `${name} reviewer description`,
    provider: "openai",
    model: "gpt-4.1",
    system_prompt: "",
    output_schema: null,
    enabled,
    version: 1,
    strategy: "single-pass",
    ci_fail_on: "critical",
    repo_intel: true,
    skill_count: 0,
  };
}

const REPO: Repo = {
  id: "repo-1",
  workspace_id: "w1",
  owner: "acme",
  name: "shop",
  full_name: "acme/shop",
  default_branch: "main",
  clone_path: null,
  last_polled_at: null,
  created_by: null,
};

function pull(id: string, number: number, title: string): PrMeta {
  return {
    id,
    number,
    title,
    author: "dev",
    branch: "feat",
    base: "main",
    head_sha: "abc",
    additions: 1,
    deletions: 1,
    files_count: 1,
    status: "open",
  };
}

const AGENTS: Agent[] = [agent(SECURITY, "Security", true), agent(PERF, "Performance", true), agent(STYLE, "Style", false)];
const ESTIMATES: RunEstimates = [
  { agent_id: SECURITY, duration_ms: 8200, cost_usd: 0.06 },
  { agent_id: PERF, duration_ms: 7400, cost_usd: 0.05 },
  { agent_id: STYLE, duration_ms: null, cost_usd: null },
];
const STARTED: ReviewRunResponse = {
  pr_id: "pr-482",
  runs: [{ run_id: "run-s", agent_id: SECURITY, agent_name: "Security" }],
  reviews: [],
  multi_agent_run_id: "mar-9",
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

let agents: Agent[];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname;
  if (path === "/repos") return json([REPO]);
  if (path === "/repos/repo-1/pulls") return json([pull("pr-482", 482, "Add rate limiting"), pull("pr-483", 483, "Fix typo")]);
  if (path === "/agents") return json(agents);
  if (path === "/multi-agent/estimates") return json(ESTIMATES);
  if (path === "/pulls/pr-482/review" && init?.method === "POST") return json(STARTED);
  return new Response("not found", { status: 404 });
});

beforeEach(() => {
  agents = AGENTS;
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
        <RepoProvider>
          <ConfigureRunView />
        </RepoProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const prSelect = () => screen.getByRole("combobox", { name: m.pullRequest });
const runButton = () => screen.getByRole("button", { name: /^Run multi-agent review/ });

/** Pick PR #482 once the active repo's pulls are listed, then wait for the agent cards. */
async function pickPr() {
  await screen.findByRole("option", { name: "#482 · Add rate limiting" });
  fireEvent.change(prSelect(), { target: { value: "pr-482" } });
  await screen.findByRole("checkbox", { name: "Security" });
  await screen.findByText("≈ 8.2s");
}

describe("ConfigureRunView", () => {
  it("AC-4: before a pull request is picked, a placeholder replaces the agents and the run button is disabled", async () => {
    renderView();
    await screen.findByRole("option", { name: "#482 · Add rate limiting" });
    // The placeholder stands in for the agent list.
    expect(screen.getByText(m.pickPrFirst)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    // Nothing can run without a pull request (G-1).
    expect(runButton()).toBeDisabled();
  });

  it("AC-5: with a pull request picked, every agent is a card, enabled ones pre-checked, and Select all checks the rest", async () => {
    renderView();
    // NFR-3: the pull-request selector has a label; PR titles are its options' text.
    expect(prSelect()).toBeInTheDocument();
    await pickPr();

    // Three agents → three labelled checkboxes; the two enabled ones are checked.
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: "Security" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Performance" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Style" })).not.toBeChecked();
    // Each card shows its agent's description.
    expect(screen.getByText("Style reviewer description")).toBeInTheDocument();
    expect(runButton()).toHaveTextContent("Run multi-agent review (2)");

    fireEvent.click(screen.getByRole("button", { name: m.selectAll }));
    // Select all checks the disabled agent too.
    expect(screen.getByRole("checkbox", { name: "Style" })).toBeChecked();
    expect(runButton()).toHaveTextContent("Run multi-agent review (3)");
  });

  it("AC-6: a workspace without agents shows the Enable agents empty state with a link to Agents", async () => {
    agents = [];
    renderView();
    // The existing empty state, linking to the Agents page.
    expect(await screen.findByText(messages.page.noAgents.title)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: messages.page.noAgents.cta })).toHaveAttribute("href", "/agents");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("AC-9: the totals are the largest checked time and the sum of the checked costs", async () => {
    renderView();
    await pickPr();
    // Security 8.2 s/$0.06 + Performance 7.4 s/$0.05 → ≈ 8.2 s · $0.11.
    expect(screen.getByText("Estimated ≈ 8.2s · $0.110")).toBeInTheDocument();
    // Both checked agents have estimates, so the totals are not partial.
    expect(screen.queryByText(m.partial)).not.toBeInTheDocument();
  });

  it("AC-8: checking an agent without an estimate marks the totals partial", async () => {
    renderView();
    await pickPr();
    fireEvent.click(screen.getByRole("checkbox", { name: "Style" }));
    // Style has no done run: its card says so for time and cost.
    expect(screen.getAllByText(m.noEstimate)).toHaveLength(2);
    // The totals keep the known values and are marked partial.
    expect(screen.getByText("Estimated ≈ 8.2s · $0.110")).toBeInTheDocument();
    expect(screen.getByText(m.partial)).toBeInTheDocument();
  });

  it("AC-10: running sends the checked agent ids for the picked PR and opens the results page", async () => {
    renderView();
    await pickPr();
    fireEvent.click(screen.getByRole("checkbox", { name: "Performance" }));

    fireEvent.click(runButton());
    await waitFor(() => expect(router.push).toHaveBeenCalled());

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    // One POST /pulls/:id/review for the picked PR with exactly the checked agents.
    expect(new URL(post![0]).pathname).toBe("/pulls/pr-482/review");
    expect(JSON.parse(String(post![1]!.body))).toEqual({ agentIds: [SECURITY] });
    // The results page of the returned multi-agent run opens.
    expect(router.push).toHaveBeenCalledWith("/multi-agent/mar-9");
  });
});
