import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, within } from "@testing-library/react";
import { Sidebar } from "@devdigest/ui";

/** M6 (SPEC-03) — the sidebar's Skills Lab group links to the Eval Dashboard. */

afterEach(cleanup);

describe("sidebar Eval Dashboard entry", () => {
  it("AC-30: the Skills Lab group has an Eval Dashboard link that opens /eval", () => {
    render(<Sidebar ctx={{ activeKey: "eval" }} />);

    const link = screen.getByRole("link", { name: "Eval Dashboard" });
    // The entry opens the dashboard route.
    expect(link).toHaveAttribute("href", "/eval");
    // It sits in the SKILLS LAB group, next to Agents.
    const group = screen.getByText("SKILLS LAB").parentElement!;
    expect(group).toContainElement(link);
    expect(within(group).getByRole("link", { name: "Agents" })).toBeInTheDocument();
  });
});
