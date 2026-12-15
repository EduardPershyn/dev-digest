import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, AgentCi, CiInstallationSummary, CiRun, Repo } from "@devdigest/shared";
import ciMessages from "../../../../../../../../messages/en/ci.json";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import { CiTab } from "./CiTab";

/** SPEC-04 — the agent's CI tab over the real hooks and a stubbed fetch. */

const m = ciMessages.ciTab;
const w = ciMessages.exportWizard;
const NOW = new Date("2026-12-15T12:00:00Z");

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets",
  provider: "openrouter",
  model: "x-ai/grok-4",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
  skill_count: 0,
};

function repo(id: string, fullName: string): Repo {
  const [owner, name] = fullName.split("/") as [string, string];
  return { id, workspace_id: "w1", owner, name, full_name: fullName, default_branch: "main", clone_path: null, last_polled_at: null, created_by: null };
}
const SHOP = repo("11111111-1111-4111-8111-111111111111", "acme/shop");
const API = repo("22222222-2222-4222-8222-222222222222", "acme/payments-api");

function installation(over: Partial<CiInstallationSummary>): CiInstallationSummary {
  return {
    id: "ci1",
    agent_id: AGENT.id,
    repo: SHOP.full_name,
    target_type: "gha",
    installed_at: "2026-12-10T10:00:00Z",
    latest_run: null,
    superseded: false,
    ...over,
  };
}

function ciRun(over: Partial<CiRun>): CiRun {
  return {
    id: "r1",
    github_run_id: 1,
    ci_installation_id: "ci1",
    agent_id: AGENT.id,
    agent_name: AGENT.name,
    repo: SHOP.full_name,
    pr_number: 1,
    pr_id: null,
    status: "succeeded",
    reason: null,
    findings_count: 1,
    blockers: 0,
    cost_usd: 0.01,
    duration_ms: 60_000,
    github_url: "https://github.com/acme/shop/actions/runs/1",
    artifact_agent: AGENT.name,
    agent_mismatch: false,
    ran_at: "2026-12-15T10:00:00Z",
    ...over,
  };
}

const INSTALLED: AgentCi = {
  active_repos: 2,
  installations: [
    installation({ latest_run: { status: "failed", ran_at: "2026-12-14T12:00:00Z" } }),
    installation({ id: "ci2", repo: API.full_name, latest_run: null }),
  ],
  runs: [],
  degraded: null,
};

type Call = { method: string; path: string; body: unknown };

function stubFetch(agentCi: AgentCi) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = new URL(url).pathname;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path === `/agents/${AGENT.id}/ci`) return Response.json(agentCi);
      if (path === "/repos") return Response.json([SHOP, API]);
      if (method === "PUT" && path === `/agents/${AGENT.id}`) return Response.json({ ...AGENT, ...body });
      return new Response("{}", { status: 404 });
    }),
  );
  return calls;
}

function renderTab() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" now={NOW} timeZone="UTC" messages={{ ci: ciMessages, agents: agentsMessages }}>
        <CiTab agent={AGENT} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const installationRows = () => within(screen.getByRole("list", { name: m.installationsTitle })).getAllByRole("listitem");

/** The wizard is open on its Target step, with its four steps labelled. */
function expectWizardOpen() {
  const dialog = screen.getByRole("dialog", { name: w.title });
  for (const label of [w.steps.target, w.steps.preview, w.steps.configure, w.steps.install]) {
    expect(within(dialog).getByText(label)).toBeInTheDocument();
  }
  return dialog;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CiTab", () => {
  it("AC-1: Add to CI and the Add repository row both open the Export Wizard with its four steps", async () => {
    stubFetch(INSTALLED);
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: m.addToCi }));
    // Add to CI opens the wizard on Target, Preview, Configure, Install.
    expectWizardOpen();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    // Escape closes it again.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: `+ ${m.addRepository}` }));
    // The Add repository row opens the same wizard.
    expectWizardOpen();
  });

  it("AC-22: shows how many repos the agent is active in and each installation's latest run as text and age", async () => {
    stubFetch(INSTALLED);
    renderTab();

    // The count comes from the agent's installations.
    expect(await screen.findByText("Active in 2 repos")).toBeInTheDocument();
    const [shop, api] = installationRows();
    // One row per installation: repository, target, latest run status as text and its age.
    expect(shop).toHaveTextContent("acme/shop");
    expect(shop).toHaveTextContent(`${w.targets.gha} · Latest run: Failed · 1 day ago`);
    // An installation without a run yet says so.
    expect(api).toHaveTextContent("acme/payments-api");
    expect(api).toHaveTextContent(`${w.targets.gha} · ${m.noRunsYet}`);
    // The auto-trigger pill is shown for each active installation.
    expect(within(shop!).getByText(/Auto-review/)).toHaveTextContent("Auto-review: ON");
  });

  it("AC-22: with no installation, an empty state offers Add to CI", async () => {
    stubFetch({ active_repos: 0, installations: [], runs: [], degraded: null });
    renderTab();

    // The empty state explains and offers Add to CI.
    expect(await screen.findByText(m.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: m.installationsTitle })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: m.addToCi }));
    // It opens the wizard.
    expectWizardOpen();
  });

  it("AC-23: shows the agent's CI run history newest first", async () => {
    stubFetch({
      ...INSTALLED,
      runs: [
        ciRun({ id: "a", github_run_id: 1, pr_number: 1, ran_at: "2026-12-13T10:00:00Z" }),
        ciRun({ id: "c", github_run_id: 3, pr_number: 3, ran_at: "2026-12-15T10:00:00Z" }),
        ciRun({ id: "b", github_run_id: 2, pr_number: 2, ran_at: "2026-12-14T10:00:00Z" }),
      ],
    });
    renderTab();

    const table = await screen.findByRole("table");
    const prs = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[1]!.textContent);
    // The most recent run is first.
    expect(prs).toEqual(["#3", "#2", "#1"]);
    // The history has the CI Runs page's columns.
    expect(within(table).getAllByRole("columnheader")).toHaveLength(8);
  });

  it("AC-24: Fail CI on is saved to the agent and says it reaches CI only after Update CI config", async () => {
    const calls = stubFetch(INSTALLED);
    renderTab();

    const select = await screen.findByRole("combobox", { name: m.failOnLabel });
    // It starts at the agent's value and offers never, critical, warning and any.
    expect(select).toHaveValue("critical");
    expect(within(select).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual([
      "never",
      "critical",
      "warning",
      "any",
    ]);
    // The note says the change needs a re-export.
    expect(screen.getByText(m.failOnNote)).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "warning" } });
    // The agent update carries only the new ci_fail_on.
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")).toBeDefined());
    expect(calls.filter((c) => c.method === "PUT")).toEqual([
      { method: "PUT", path: `/agents/${AGENT.id}`, body: { ci_fail_on: "warning" } },
    ]);
    expect(await screen.findByText(m.failOnSaved)).toBeInTheDocument();
    expect(select).toHaveValue("warning");
  });

  it("AC-25: Update CI config opens the wizard on that installation's repository", async () => {
    stubFetch(INSTALLED);
    renderTab();

    await screen.findByText("Active in 2 repos");
    const api = installationRows()[1]!;
    await waitFor(() => expect(screen.getAllByRole("button", { name: m.updateConfig })).toHaveLength(2));
    fireEvent.click(within(api).getByRole("button", { name: m.updateConfig }));

    const dialog = expectWizardOpen();
    // The wizard's repository is the installation's one, not the first repository.
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: w.repoLabel })).toHaveValue(API.id));
  });

  it("AC-32: when GitHub can't be read, a banner gives the reason and stored runs are still shown", async () => {
    stubFetch({ ...INSTALLED, runs: [ciRun({})], degraded: "GitHub token is missing" });
    renderTab();

    // The banner holds the reason.
    expect(await screen.findByRole("status")).toHaveTextContent(
      ciMessages.runs.degraded.replace("{reason}", "GitHub token is missing"),
    );
    // The runs already stored are listed.
    expect(within(screen.getByRole("table")).getByText("#1")).toBeInTheDocument();
  });
});
