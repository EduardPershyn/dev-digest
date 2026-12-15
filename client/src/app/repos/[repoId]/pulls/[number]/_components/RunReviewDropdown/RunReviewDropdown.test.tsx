import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, ReviewRunResponse, RunEstimates } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/prReview.json";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

import { RunReviewDropdown } from "./RunReviewDropdown";

const SECURITY = "11111111-1111-4111-8111-111111111111";
const PERF = "22222222-2222-4222-8222-222222222222";
const STYLE = "33333333-3333-4333-8333-333333333333";

function agent(id: string, name: string, enabled: boolean): Agent {
  return {
    id,
    name,
    description: `${name} reviewer`,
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

const AGENTS: Agent[] = [agent(SECURITY, "Security", true), agent(PERF, "Performance", true), agent(STYLE, "Style", false)];
const ESTIMATES: RunEstimates = [
  { agent_id: SECURITY, duration_ms: 8200, cost_usd: 0.06 },
  { agent_id: PERF, duration_ms: 7400, cost_usd: 0.05 },
  { agent_id: STYLE, duration_ms: null, cost_usd: null },
];
const STARTED: ReviewRunResponse = {
  pr_id: "pr1",
  runs: [
    { run_id: "run-s", agent_id: SECURITY, agent_name: "Security" },
    { run_id: "run-t", agent_id: STYLE, agent_name: "Style" },
  ],
  reviews: [],
  multi_agent_run_id: "mar-1",
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** The API at the network boundary: agents, estimates and the run request. */
function stubApi() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/agents")) return json(AGENTS);
    if (url.endsWith("/multi-agent/estimates")) return json(ESTIMATES);
    if (url.endsWith("/pulls/pr1/review") && init?.method === "POST") return json(STARTED);
    return new Response("not found", { status: 404 });
  });
}

let fetchMock: ReturnType<typeof stubApi>;
beforeEach(() => {
  fetchMock = stubApi();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderWithIntl(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

/** Open the picker and wait until the agents (and their estimates) are listed. */
async function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: /Run Review/ }));
  await screen.findByRole("checkbox", { name: /Security/ });
  await screen.findByText("~8.2s");
}

const runButton = () => screen.getByRole("button", { name: /^Run multi-agent review/ });

describe("RunReviewDropdown (smoke)", () => {
  it("renders the trigger label", () => {
    renderWithIntl(<RunReviewDropdown prId="pr1" />);
    expect(screen.getByText("Run Review")).toBeInTheDocument();
  });
});

describe("RunReviewDropdown — Pick agents to run (SPEC-04)", () => {
  it("AC-1: lists every agent as a checkbox, enabled ones pre-checked, with estimates and no Run all item", async () => {
    renderWithIntl(<RunReviewDropdown prId="pr1" />);
    await openPicker();

    // The menu is the agent picker.
    expect(screen.getByText(messages.runReview.pickAgents)).toBeInTheDocument();
    // One checkbox per workspace agent; enabled agents start checked, the disabled one does not.
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: /Security/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Performance/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Style/ })).not.toBeChecked();
    // Each agent carries its time estimate, or "no estimate yet" without a done run.
    expect(screen.getByRole("checkbox", { name: /Security.*~8\.2s/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Performance.*~7\.4s/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Style.*no estimate yet/ })).toBeInTheDocument();
    // Clear, the run button and Configure agents… are offered.
    expect(screen.getByRole("button", { name: messages.runReview.clear })).toBeInTheDocument();
    expect(runButton()).toHaveTextContent("Run multi-agent review (2)");
    expect(screen.getByRole("button", { name: messages.runReview.configureAgents })).toBeInTheDocument();
    // The old "Run all enabled agents" item is gone, and no single-agent item runs on click.
    expect(screen.queryByText(/Run all/)).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    // Escape closes the picker.
    expect(screen.queryByText(messages.runReview.pickAgents)).not.toBeInTheDocument();
  });

  it("AC-2: the run button is disabled with no agent checked and always counts the checked agents", async () => {
    renderWithIntl(<RunReviewDropdown prId="pr1" />);
    await openPicker();

    fireEvent.click(screen.getByRole("button", { name: messages.runReview.clear }));
    // Clear unchecks every agent: nothing to run, the label says (0).
    expect(screen.getAllByRole("checkbox").every((c) => c.getAttribute("aria-checked") === "false")).toBe(true);
    expect(runButton()).toBeDisabled();
    expect(runButton()).toHaveTextContent("(0)");

    fireEvent.click(screen.getByRole("checkbox", { name: /Security/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Style/ }));
    // Two checked agents → enabled, label ends "(2)".
    expect(runButton()).toBeEnabled();
    expect(runButton().textContent).toMatch(/\(2\)$/);
  });

  it("AC-3: running sends exactly the checked agent ids and opens the returned multi-agent run", async () => {
    const onRunStart = vi.fn();
    const onRunsStarted = vi.fn();
    const onRunSettled = vi.fn();
    renderWithIntl(
      <RunReviewDropdown prId="pr1" onRunStart={onRunStart} onRunsStarted={onRunsStarted} onRunSettled={onRunSettled} />,
    );
    await openPicker();
    // Check the disabled Style agent, uncheck Performance: Security + Style remain.
    fireEvent.click(screen.getByRole("checkbox", { name: /Style/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Performance/ }));

    fireEvent.click(runButton());
    await waitFor(() => expect(router.push).toHaveBeenCalled());

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    // One POST /pulls/:id/review whose body holds exactly the checked agent ids.
    expect(post?.[0]).toMatch(/\/pulls\/pr1\/review$/);
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ agentIds: [SECURITY, STYLE] });
    // The results page of the returned multi-agent run opens.
    expect(router.push).toHaveBeenCalledWith("/multi-agent/mar-1");
    // The PR page's existing run callbacks still fire, with the started run ids.
    expect(onRunStart).toHaveBeenCalledTimes(1);
    expect(onRunsStarted).toHaveBeenCalledWith(["run-s", "run-t"]);
    expect(onRunSettled).toHaveBeenCalledTimes(1);
  });

  it("EC-18: a merged PR keeps the muted merged warning in the picker", async () => {
    renderWithIntl(<RunReviewDropdown prId="pr1" warnMerged />);
    await openPicker();
    // The warning leads the picker; running stays possible.
    expect(screen.getByText(messages.runReview.mergedWarning)).toBeInTheDocument();
    expect(runButton()).toBeEnabled();
  });
});
