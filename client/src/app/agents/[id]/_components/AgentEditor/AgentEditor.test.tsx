import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent } from "@devdigest/shared";
import messages from "../../../../../../messages/en/agents.json";
import evalMessages from "../../../../../../messages/en/eval.json";
import ciMessages from "../../../../../../messages/en/ci.json";
import { ToastProvider } from "@/lib/toast";

// Mock the data hooks so the editor renders without a network/query client.
vi.mock("@/lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, data: undefined }),
  useProviderModels: () => ({ data: [{ id: "gpt-4.1", provider: "openai" }] }),
}));

import { AgentEditor } from "./AgentEditor";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets and injection",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
  skill_count: 0,
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ agents: messages }}>
      <ToastProvider>{ui}</ToastProvider>
    </NextIntlClientProvider>,
  );
}

describe("A2 Agent Editor (smoke)", () => {
  it("renders the Config tab fields", () => {
    renderWithIntl(<AgentEditor agent={AGENT} tab="config" onTab={() => {}} />);
    expect(screen.getByText("Config")).toBeInTheDocument();
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(screen.getByText("Save agent")).toBeInTheDocument();
  });

  it("M6: offers an Evals tab that renders the agent's eval cases and run history", async () => {
    // The tab's data comes from the eval routes: an empty dataset and no runs.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = new URL(url).pathname.endsWith("/eval-cases")
          ? { dataset_version: 0, runnable_cases: 0, cases: [] }
          : [];
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="en" messages={{ agents: messages, eval: evalMessages }}>
          <ToastProvider>
            <AgentEditor agent={AGENT} tab="evals" onTab={() => {}} />
          </ToastProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );

    // The editor lists an Evals tab next to the others.
    expect(screen.getByText(messages.editor.tabs.evals)).toBeInTheDocument();
    // Selecting it shows the agent's (empty) dataset and history.
    expect(await screen.findByText(evalMessages.evalsTab.emptyCases)).toBeInTheDocument();
    expect(await screen.findByText(evalMessages.evalsTab.runs.empty)).toBeInTheDocument();
  });

  it("SPEC-04: offers a CI tab that renders the agent's CI installations", async () => {
    // The tab's data comes from GET /agents/:id/ci and the workspace's repositories.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = new URL(url).pathname.endsWith("/ci")
          ? { active_repos: 0, installations: [], runs: [], degraded: null }
          : [];
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="en" messages={{ agents: messages, ci: ciMessages }}>
          <ToastProvider>
            <AgentEditor agent={AGENT} tab="ci" onTab={() => {}} />
          </ToastProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );

    // The editor lists a CI tab next to the others.
    expect(screen.getByText(messages.editor.tabs.ci)).toBeInTheDocument();
    // Selecting it shows the CI tab, here with no installation yet.
    expect(await screen.findByText(ciMessages.ciTab.emptyTitle)).toBeInTheDocument();
  });
});
