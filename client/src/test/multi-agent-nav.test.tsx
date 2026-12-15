import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { NAV, Sidebar } from "@devdigest/ui";
import { activeKeyFor } from "@/components/app-shell/helpers";

/** M7 (SPEC-04) — the sidebar's GLOBAL group opens Multi-Agent Review. */

afterEach(cleanup);

describe("sidebar Multi-Agent Review entry", () => {
  it("AC-11: a GLOBAL section links to /multi-agent, active on the Configure Run and results pages", () => {
    const global = NAV.find((g) => g.section === "GLOBAL");
    // The nav data has a GLOBAL section holding the Multi-Agent Review item.
    expect(global?.items).toContainEqual(
      expect.objectContaining({ key: "multi-agent", label: "Multi-Agent Review", href: "/multi-agent" }),
    );

    // Both the Configure Run page and a results page select that item.
    expect(activeKeyFor("/multi-agent")).toBe("multi-agent");
    expect(activeKeyFor("/multi-agent/3f1c2b7e-0000-4000-8000-000000000000")).toBe("multi-agent");

    render(<Sidebar ctx={{ activeKey: activeKeyFor("/multi-agent/x") }} />);
    const link = screen.getByRole("link", { name: "Multi-Agent Review" });
    // The rendered entry opens the Configure Run page and sits under the GLOBAL heading.
    expect(link).toHaveAttribute("href", "/multi-agent");
    expect(screen.getByText("GLOBAL").parentElement).toContainElement(link);
    // On a results page the entry is drawn active (bold).
    expect((link.firstElementChild as HTMLElement).style.fontWeight).toBe("600");
  });
});
