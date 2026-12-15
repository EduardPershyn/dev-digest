import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../../../messages/en/runs.json";
import { GroupChip } from "./GroupChip";

/** SPEC-04 — the "+N agents" chip on a grouped finding. */

afterEach(cleanup);

function renderChip(names: (string | null)[]) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      <GroupChip names={names} />
    </NextIntlClientProvider>,
  );
}

describe("GroupChip", () => {
  it("AC-28: names the other agents of the group, and renders nothing for a lone finding", () => {
    renderChip(["Performance"]);
    const chip = screen.getByText("+1 agent: Performance");
    // One other agent → "+1 agent" with its name, also as the tooltip.
    expect(chip).toHaveAttribute("title", "Performance");
    cleanup();

    renderChip(["Performance", null]);
    // Two others, one of them deleted (EC-4) → "+2 agents" naming "Unknown agent".
    expect(screen.getByText("+2 agents: Performance, Unknown agent")).toBeInTheDocument();
    cleanup();

    const { container } = renderChip([]);
    // A single-finding group has no chip.
    expect(container).toBeEmptyDOMElement();
  });
});
