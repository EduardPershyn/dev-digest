import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalCaseTarget, MultiAgentRun } from "@devdigest/shared";
import messages from "../../../../../../messages/en/runs.json";
import prReview from "../../../../../../messages/en/prReview.json";
import evalMessages from "../../../../../../messages/en/eval.json";
import { useMultiAgentRun } from "@/lib/hooks/multi-agent";
import { PERF, RUN, SECURITY, SECURITY_KEY } from "../MultiAgentResultsView/fixtures";
import { AgentTabs } from "./AgentTabs";

/** SPEC-04 results page, Tabs + detail mode, over the real hooks and a stubbed fetch: the run
    is read by `useMultiAgentRun`, and finding actions go through the existing routes. */

const r = messages.multiAgent.results;
const f = prReview.finding;
const ACCEPTED_AT = "2026-12-15T10:05:00Z";

let current: MultiAgentRun;
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname;
  if (path === "/multi-agent/runs/mar-1") return json(current);
  if (path === `/findings/${SECURITY_KEY.id}/accept` && init?.method === "POST") {
    // The server stores the decision; the next read of the run carries it.
    const accepted = { ...SECURITY_KEY, accepted_at: ACCEPTED_AT };
    current = {
      ...current,
      agents: current.agents.map((a) =>
        a.run_id === SECURITY.run_id ? { ...a, findings: a.findings.map((x) => (x.id === accepted.id ? accepted : x)) } : a,
      ),
    };
    return json({ finding: accepted });
  }
  if (path === `/findings/${SECURITY_KEY.id}/eval-case`) {
    const target: EvalCaseTarget = {
      finding_id: SECURITY_KEY.id,
      existing_case: { id: "c1", name: "acme/shop#482@abc123" },
      suggested_name: "acme/shop#482@abc123",
      already_in: { case_id: "c1", case_name: "acme/shop#482@abc123" },
    };
    return json(target);
  }
  return new Response("not found", { status: 404 });
});

beforeEach(() => {
  current = RUN;
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** The results page's data flow without its chrome: read the run, render the tabs. */
function Harness({ onViewTrace }: { onViewTrace: (runId: string) => void }) {
  const { data } = useMultiAgentRun("mar-1");
  return data ? <AgentTabs run={data} onViewTrace={onViewTrace} /> : null;
}

function renderTabs(onViewTrace = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ runs: messages, prReview, eval: evalMessages }}>
        <Harness onViewTrace={onViewTrace} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onViewTrace;
}

const tab = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const card = (title: string) => screen.getByText(title).closest("[data-finding-id]") as HTMLElement;

describe("AgentTabs", () => {
  it("AC-23: a tab per agent with its score; the panel shows summary, score, duration, cost, View trace and the finding details with a disabled Learn", async () => {
    current = {
      ...RUN,
      agents: RUN.agents.map((a) =>
        a.run_id === SECURITY.run_id
          ? { ...a, findings: [{ ...SECURITY_KEY, accepted_at: ACCEPTED_AT }, ...a.findings.slice(1)] }
          : a,
      ),
    };
    const onViewTrace = renderTabs();
    await screen.findByText(SECURITY.summary!);

    // One tab per agent, each carrying its score (Style failed and has none).
    expect(tab("Security")).toHaveTextContent("72");
    expect(tab("Performance")).toHaveTextContent("85");
    expect(tab("Style")).toBeInTheDocument();
    // The first tab is open: its summary, score, duration and cost.
    expect(screen.getByText("score 72")).toBeInTheDocument();
    expect(screen.getByText("8.2s")).toBeInTheDocument();
    expect(screen.getByText("$0.060")).toBeInTheDocument();

    fireEvent.click(screen.getByText(SECURITY_KEY.title));
    const key = within(card(SECURITY_KEY.title));
    // Expanded: confidence, rationale and the suggested fix.
    expect(key.getByText("95% conf")).toBeInTheDocument();
    expect(key.getByText(f.suggestedFix)).toBeInTheDocument();
    expect(key.getByText("Move the key to an environment variable.")).toBeInTheDocument();
    // The four actions: Accept, Dismiss, Turn into eval case, and Learn — disabled until Memory.
    expect(key.getByRole("button", { name: f.accept })).toBeEnabled();
    expect(key.getByRole("button", { name: f.dismiss })).toBeEnabled();
    expect(key.getByRole("button", { name: f.toEvalCase })).toBeEnabled();
    expect(key.getByRole("button", { name: f.learn })).toBeDisabled();
    expect(key.getByRole("button", { name: f.learn })).toHaveAttribute("title", f.learnTooltip);

    fireEvent.click(screen.getByRole("button", { name: r.viewTrace }));
    // View trace opens this agent's run.
    expect(onViewTrace).toHaveBeenCalledWith("run-s");
  });

  it("AC-24: Accept uses the existing finding route and shows the accepted state; eval opens the dialog for the finding's agent", async () => {
    renderTabs();
    await screen.findByText(SECURITY_KEY.title);
    fireEvent.click(screen.getByText(SECURITY_KEY.title));

    fireEvent.click(within(card(SECURITY_KEY.title)).getByRole("button", { name: f.accept }));
    // The new state comes back with the refreshed run.
    await within(card(SECURITY_KEY.title)).findByText(f.accepted);
    // One POST to the existing accept route of that original finding.
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts.map(([url]) => new URL(url).pathname)).toEqual([`/findings/${SECURITY_KEY.id}/accept`]);

    fireEvent.click(within(card(SECURITY_KEY.title)).getByRole("button", { name: f.toEvalCase }));
    const dialog = await screen.findByRole("dialog");
    // The SPEC-03 dialog opens for this finding, tied to Security's agent (its Evals tab link).
    await waitFor(() =>
      expect(within(dialog).getByRole("link", { name: evalMessages.fromFinding.openEvals })).toHaveAttribute(
        "href",
        "/agents/agent-s?tab=evals",
      ),
    );
  });

  it("AC-22: a failed agent's tab shows its status and stored error and keeps View trace", async () => {
    const onViewTrace = renderTabs();
    await screen.findByText(SECURITY.summary!);
    fireEvent.click(tab("Style"));
    // Status and error as text.
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.getByText("No API key configured for openai")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: r.viewTrace }));
    // Its trace stays reachable.
    expect(onViewTrace).toHaveBeenCalledWith("run-t");
  });

  it("AC-28: a grouped finding's card carries a +1 agent chip naming the other agent, in both tabs", async () => {
    renderTabs();
    await screen.findByText(SECURITY_KEY.title);
    // Security's key finding names Performance.
    expect(screen.getByText("+1 agent: Performance")).toBeInTheDocument();

    fireEvent.click(tab("Performance"));
    // Performance's grouped finding names Security.
    expect(await screen.findByText(PERF.findings[0]!.title)).toBeInTheDocument();
    expect(screen.getByText("+1 agent: Security")).toBeInTheDocument();
  });
});
