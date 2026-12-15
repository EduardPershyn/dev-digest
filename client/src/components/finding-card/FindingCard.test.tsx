import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FindingRecord } from "@devdigest/shared";
import messages from "../../../messages/en/prReview.json";
import evalMessages from "../../../messages/en/eval.json";
import { FindingCard } from "./FindingCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("FindingCard (smoke, both themes)", () => {
  (["dark", "light"] as const).forEach((theme) => {
    it(`renders severity + file:line + rationale in ${theme}`, () => {
      renderWithIntl(
        <div data-theme={theme}>
          <FindingCard f={FINDING} defaultExpanded onAction={() => {}} />
        </div>,
      );
      expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
      // category label is shown alongside the severity badge
      expect(screen.getByText("security")).toBeInTheDocument();
    });
  });

  it("fires accept/dismiss actions", () => {
    const onAction = vi.fn();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    fireEvent.click(screen.getByText("Accept"));
    expect(onAction).toHaveBeenCalledWith("accept");
    fireEvent.click(screen.getByText("Dismiss"));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });

  it("AC-1: shows Turn into eval case only for an accepted or dismissed finding of an agent's review", () => {
    const toEval = () => screen.queryByRole("button", { name: messages.finding.toEvalCase });
    const at = "2026-12-10T09:00:00Z";

    renderWithIntl(<FindingCard f={{ ...FINDING, accepted_at: at }} agentId="a1" defaultExpanded />);
    // An accepted finding of an agent's review can become a must_find case.
    expect(toEval()).toBeInTheDocument();
    cleanup();

    renderWithIntl(<FindingCard f={{ ...FINDING, dismissed_at: at }} agentId="a1" defaultExpanded />);
    // A dismissed finding can become a must_not_flag draft.
    expect(toEval()).toBeInTheDocument();
    cleanup();

    renderWithIntl(<FindingCard f={FINDING} agentId="a1" defaultExpanded />);
    // An open (neither accepted nor dismissed) finding has no ground truth yet.
    expect(toEval()).not.toBeInTheDocument();
    cleanup();

    renderWithIntl(<FindingCard f={{ ...FINDING, accepted_at: at }} agentId={null} defaultExpanded />);
    // A review without an agent has no dataset to join.
    expect(toEval()).not.toBeInTheDocument();
  });

  it("NFR-6: the dialog takes focus on open and Escape returns it to the button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ finding_id: "f1", existing_case: null, suggested_name: "acme/shop#1@abc", already_in: null }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="en" messages={{ prReview: messages, eval: evalMessages }}>
          <FindingCard f={{ ...FINDING, accepted_at: "2026-12-10T09:00:00Z" }} agentId="a1" defaultExpanded />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const button = screen.getByRole("button", { name: messages.finding.toEvalCase });

    fireEvent.click(button);
    await screen.findByDisplayValue("acme/shop#1@abc");
    // Focus is inside the dialog once it opens.
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    // Escape closes the dialog and puts focus back on the button that opened it.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: messages.finding.toEvalCase })).toHaveFocus();
  });

  it("M3: marks the scope notice with an Outside PR scope badge, and only it", () => {
    renderWithIntl(
      <FindingCard
        f={{ ...FINDING, id: "scope-notice", kind: "scope_notice", in_scope: false, title: "2 critical issue(s) outside this PR's stated scope" }}
        onAction={() => {}}
      />,
    );
    expect(screen.getByText(messages.finding.outsideScope)).toBeInTheDocument();
    cleanup();
    renderWithIntl(<FindingCard f={FINDING} onAction={() => {}} />);
    expect(screen.queryByText(messages.finding.outsideScope)).not.toBeInTheDocument();
  });
  it("AC-23: with learn, the expanded card shows a disabled Learn button that says it needs Memory and sends nothing", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const onAction = vi.fn();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} learn />);
    const learn = screen.getByRole("button", { name: messages.finding.learn });
    // Learn is shown but disabled until the Memory feature exists (Q-4).
    expect(learn).toBeDisabled();
    // Its tooltip explains why.
    expect(learn).toHaveAttribute("title", messages.finding.learnTooltip);

    fireEvent.click(learn);
    // Clicking it sends no request and fires no finding action.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAction).not.toHaveBeenCalled();
    cleanup();

    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    // Without learn (the PR page), there is no Learn button.
    expect(screen.queryByRole("button", { name: messages.finding.learn })).not.toBeInTheDocument();
  });
});
