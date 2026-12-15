import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { MultiAgentRunAgent } from "@devdigest/shared";
import messages from "../../../../../../messages/en/runs.json";
import { RUN, STYLE } from "../MultiAgentResultsView/fixtures";
import { AgentColumns } from "./AgentColumns";

/** SPEC-04 results page, Columns mode: one column per agent run. */

const r = messages.multiAgent.results;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderColumns(agents: MultiAgentRunAgent[] = RUN.agents, onViewTrace = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      <AgentColumns agents={agents} groups={RUN.groups} onViewTrace={onViewTrace} />
    </NextIntlClientProvider>,
  );
  return onViewTrace;
}

const column = (name: string) => screen.getByRole("region", { name });

describe("AgentColumns", () => {
  it("AC-21: each column shows the agent's name, status, score, duration, cost, findings and View trace", () => {
    const onViewTrace = renderColumns();
    // One column per agent run.
    expect(screen.getAllByRole("region")).toHaveLength(3);

    const security = within(column("Security"));
    // Status as text, the score, the duration and the cost.
    expect(security.getByText("done")).toBeInTheDocument();
    expect(security.getByText("score 72")).toBeInTheDocument();
    expect(security.getByText("8.2s")).toBeInTheDocument();
    expect(security.getByText("$0.060")).toBeInTheDocument();
    // Each finding: its severity as text, its title and file:line.
    const key = security.getByRole("listitem", { name: "Hardcoded Stripe secret key" });
    expect(key).toHaveTextContent("Critical");
    expect(key).toHaveTextContent("src/config.ts:11");
    expect(security.getByText("src/api.ts:40-44")).toBeInTheDocument();

    fireEvent.click(security.getByRole("button", { name: r.viewTrace }));
    // View trace asks for that agent's run.
    expect(onViewTrace).toHaveBeenCalledWith("run-s");
  });

  it("AC-22: a failed or cancelled run shows its status and stored error as text and keeps View trace", () => {
    const cancelled: MultiAgentRunAgent = { ...STYLE, run_id: "run-c", agent_name: "Docs", status: "cancelled", error: "Cancelled by user" };
    const onViewTrace = renderColumns([STYLE, cancelled]);

    const style = within(column("Style"));
    // EC-1: a missing provider key → "failed" with the stored error.
    expect(style.getByText("failed")).toBeInTheDocument();
    expect(style.getByText("No API key configured for openai")).toBeInTheDocument();
    // EC-15: a cancelled run reads "cancelled" with its error.
    expect(within(column("Docs")).getByText("cancelled")).toBeInTheDocument();
    expect(within(column("Docs")).getByText("Cancelled by user")).toBeInTheDocument();

    fireEvent.click(style.getByRole("button", { name: r.viewTrace }));
    // The trace stays reachable for a failed run (EC-16).
    expect(onViewTrace).toHaveBeenCalledWith("run-t");
  });

  it("AC-28: a finding grouped with another agent's carries a +1 agent chip naming it, on both findings", () => {
    renderColumns();
    // Security's key finding names Performance …
    const securityKey = within(column("Security")).getByRole("listitem", { name: "Hardcoded Stripe secret key" });
    expect(securityKey).toHaveTextContent("+1 agent: Performance");
    // … and Performance's names Security.
    const perfKey = within(column("Performance")).getByRole("listitem", { name: "Stripe key committed" });
    expect(perfKey).toHaveTextContent("+1 agent: Security");
    // A finding only one agent raised has no chip.
    const lone = within(column("Security")).getByRole("listitem", { name: "Missing test for the limiter" });
    expect(lone).not.toHaveTextContent("+1 agent");
  });

  it("EC-4: a deleted agent's column is titled Unknown agent and still lists its findings", () => {
    renderColumns([{ ...RUN.agents[1]!, agent_id: null, agent_name: null }]);
    // The column keeps its findings under "Unknown agent".
    expect(within(column(r.unknownAgent)).getByText("Stripe key committed")).toBeInTheDocument();
  });
});
