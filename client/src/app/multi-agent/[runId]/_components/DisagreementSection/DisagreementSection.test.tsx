import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { FindingGroup } from "@devdigest/shared";
import messages from "../../../../../../messages/en/runs.json";
import { PERF, RUN, SECURITY, STYLE } from "../MultiAgentResultsView/fixtures";
import { DisagreementSection } from "./DisagreementSection";

/** SPEC-04 — "Where agents disagree": one row per group, one take per agent of the run. */

const c = messages.multiAgent.results.conflicts;

afterEach(cleanup);

function renderSection(groups: FindingGroup[], agents = RUN.agents) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      <DisagreementSection groups={groups} agents={agents} />
    </NextIntlClientProvider>,
  );
}

/** A group all three done agents flagged with the same severity: no conflict. */
const AGREED: FindingGroup = {
  id: "g-agree",
  file: "src/db.ts",
  start_line: 5,
  end_line: 5,
  title: "SQL built from user input",
  members: [
    { finding_id: "x1", agent_id: "agent-s", run_id: "run-s", severity: "CRITICAL", title: "SQL built from user input" },
    { finding_id: "x2", agent_id: "agent-p", run_id: "run-p", severity: "CRITICAL", title: "Injectable query" },
    { finding_id: "x3", agent_id: "agent-t", run_id: "run-t", severity: "CRITICAL", title: "Raw SQL" },
  ],
  conflict: false,
};

describe("DisagreementSection", () => {
  it("AC-29: a row shows the location, the title and each agent's take — its finding, did not flag, or its status", () => {
    // The 1-agent group: Security flagged it, Performance finished without it, Style failed.
    renderSection([RUN.groups[1]!]);
    const row = screen.getByRole("listitem", { name: /src\/api\.ts:40-44/ });
    // The row is labelled by its location and shows the group's title.
    expect(within(row).getAllByText("Missing test for the limiter").length).toBeGreaterThan(0);

    const take = (name: string) => within(row).getByRole("listitem", { name });
    // Security: the severity (as text) and the original title of its finding.
    expect(take(SECURITY.agent_name!)).toHaveTextContent("Suggestion");
    expect(take(SECURITY.agent_name!)).toHaveTextContent("Missing test for the limiter");
    // Performance is done without a member: "did not flag".
    expect(take(PERF.agent_name!)).toHaveTextContent(c.didNotFlag);
    // Style failed: its status, never "did not flag".
    expect(take(STYLE.agent_name!)).toHaveTextContent("failed");
    expect(take(STYLE.agent_name!)).not.toHaveTextContent(c.didNotFlag);
    // EC-14: only the three agents of the run have takes.
    expect(within(row).getAllByRole("listitem")).toHaveLength(3);
  });

  it("AC-30: Show only conflicts hides agreed groups; off shows every group", () => {
    renderSection([AGREED, RUN.groups[0]!]);
    const toggle = screen.getByRole("switch", { name: c.onlyConflicts });
    // NFR-3: the toggle is a labelled switch, on by default.
    expect(toggle).toBeChecked();
    // On: the 3-of-3 same-severity group is hidden; the severity conflict stays.
    expect(screen.queryByText("SQL built from user input")).not.toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: /src\/config\.ts:11/ })).toBeInTheDocument();

    fireEvent.click(toggle);
    // Off: every group, the agreed one included.
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole("listitem", { name: /src\/db\.ts:5/ })).toBeInTheDocument();
  });

  it("AC-31: with no group left to show, a one-line empty state", () => {
    renderSection([AGREED]);
    // Toggle on and nothing conflicts → the agents agree.
    expect(screen.getByText(c.emptyConflicts)).toBeInTheDocument();
    cleanup();

    renderSection([]);
    fireEvent.click(screen.getByRole("switch", { name: c.onlyConflicts }));
    // Toggle off and no findings at all → nothing to compare.
    expect(screen.getByText(c.emptyGroups)).toBeInTheDocument();
  });

  it("AC-31: while an agent is still running, the empty state does not claim the agents agree", () => {
    const agents = RUN.agents.map((a, i) => (i === 0 ? { ...a, status: "running" as const } : a));
    renderSection([AGREED], agents);
    // A conflict can still appear when the running agent finishes, so the line says so.
    expect(screen.getByText(c.emptyConflictsRunning)).toBeInTheDocument();
    expect(screen.queryByText(c.emptyConflicts)).not.toBeInTheDocument();
  });
});
