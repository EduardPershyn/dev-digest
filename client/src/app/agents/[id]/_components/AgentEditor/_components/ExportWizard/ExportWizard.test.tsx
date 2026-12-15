import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, Repo } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/ci.json";
import { ExportWizard } from "./ExportWizard";

/** SPEC-04 — the Export Wizard shell: an accessible dialog with four steps. */

const m = messages.exportWizard;
const AGENT = { id: "ag1", name: "Security Reviewer" } as Agent;
const REPO: Repo = {
  id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "w1",
  owner: "acme",
  name: "shop",
  full_name: "acme/shop",
  default_branch: "main",
  clone_path: null,
  last_polled_at: null,
  created_by: null,
};

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      new URL(url).pathname === "/repos" ? Response.json([REPO]) : new Response("{}", { status: 404 }),
    ),
  );
}

function renderWizard(onClose: () => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ ci: messages }}>
        <ExportWizard agent={AGENT} onClose={onClose} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ExportWizard", () => {
  it("NFR-4: a dialog labelled by its title that keeps focus inside and closes on Escape", async () => {
    stubFetch();
    const onClose = vi.fn();
    renderWizard(onClose);

    // The wizard is a modal dialog named by its title.
    const dialog = screen.getByRole("dialog", { name: m.title });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    // Its four steps are labelled Target, Preview, Configure, Install.
    for (const label of Object.values(m.steps)) expect(screen.getByText(label)).toBeInTheDocument();
    // Focus moves into the dialog on open.
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    // Tab from the last focusable control wraps to the first one, inside the dialog.
    await screen.findByRole("combobox", { name: m.repoLabel });
    const focusables = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select")];
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(first).toHaveFocus();
    // Shift+Tab from the first control wraps to the last one.
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    // Focus that escaped the dialog is pulled back on the next Tab.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    // Escape closes the wizard.
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
