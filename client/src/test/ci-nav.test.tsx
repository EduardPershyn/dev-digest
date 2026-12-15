import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { Sidebar } from "@devdigest/ui";
import { activeKeyFor } from "@/components/app-shell/helpers";

/** SPEC-04 — the sidebar's GLOBAL group links to the CI Runs page. */

afterEach(cleanup);

describe("sidebar CI Runs entry", () => {
  it("AC-33: the sidebar shows a CI Runs entry that opens /ci-runs, active on that page", () => {
    render(<Sidebar ctx={{ activeKey: activeKeyFor("/ci-runs") }} />);

    const link = screen.getByRole("link", { name: "CI Runs" });
    // The entry opens the CI Runs route.
    expect(link).toHaveAttribute("href", "/ci-runs");
    // It sits in the GLOBAL group.
    const group = screen.getByText("GLOBAL").parentElement!;
    expect(group).toContainElement(link);
    // On /ci-runs the shell marks the CI Runs entry as the active one.
    expect(activeKeyFor("/ci-runs")).toBe("ci-runs");
    expect(link.firstElementChild).toHaveStyle({ fontWeight: "600" });
  });
});
