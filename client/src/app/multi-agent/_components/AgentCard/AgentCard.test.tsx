import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../../messages/en/runs.json";
import { AgentCard } from "./AgentCard";

/** SPEC-04 Configure Run — one agent's card: checkbox, name, description, estimates. */

const m = messages.multiAgent.configure;
const SECURITY = { id: "a1", name: "Security", description: "Finds secrets and injection risks.", enabled: true };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderCard(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("AgentCard", () => {
  it("AC-5: shows a labelled checkbox, the name, the description and the time and cost estimates", () => {
    const onChange = vi.fn();
    renderCard(
      <AgentCard
        agent={SECURITY}
        estimate={{ agent_id: "a1", duration_ms: 8200, cost_usd: 0.06 }}
        checked
        onChange={onChange}
      />,
    );
    const box = screen.getByRole("checkbox", { name: "Security" });
    // The card's checkbox is labelled with the agent's name (NFR-3) and reflects `checked`.
    expect(box).toBeChecked();
    // The description, not a verdict, describes the agent before it ran (G-3).
    expect(screen.getByText(SECURITY.description)).toBeInTheDocument();
    // The estimates: mean duration 8.2 s and mean cost $0.06.
    expect(screen.getByText("≈ 8.2s")).toBeInTheDocument();
    expect(screen.getByText("$0.060")).toBeInTheDocument();

    fireEvent.click(box);
    // Clicking a checked box asks to uncheck the agent.
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("AC-8: shows no estimate yet for a missing time or cost, and marks a disabled agent", () => {
    renderCard(
      <AgentCard
        agent={{ ...SECURITY, enabled: false }}
        estimate={{ agent_id: "a1", duration_ms: 3000, cost_usd: null }}
        checked={false}
        onChange={() => {}}
      />,
    );
    // A known time is shown; the unknown cost reads "no estimate yet".
    expect(screen.getByText("≈ 3.0s")).toBeInTheDocument();
    expect(screen.getAllByText(m.noEstimate)).toHaveLength(1);
    // A disabled agent is listed (it can still run, EC-8) and says it is disabled.
    expect(screen.getByText(m.disabled)).toBeInTheDocument();
    cleanup();

    renderCard(<AgentCard agent={SECURITY} checked={false} onChange={() => {}} />);
    // No done run with the current model: both values read "no estimate yet".
    expect(screen.getAllByText(m.noEstimate)).toHaveLength(2);
  });
});
