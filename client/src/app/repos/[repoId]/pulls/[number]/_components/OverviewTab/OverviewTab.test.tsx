import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PrBrief } from "@devdigest/shared";
import briefMessages from "../../../../../../../../messages/en/brief.json";
import blastMessages from "../../../../../../../../messages/en/blast.json";
import prReviewMessages from "../../../../../../../../messages/en/prReview.json";
import { OverviewTab } from "./OverviewTab";
import { openFileParams, parseFocusLine, prPageUrl } from "../PrDetailView/helpers";

/** M5 — Overview renders the PR Brief, then the Description (G-8); a focus click opens Files
    changed through one URL replace built by the PR page (AC-7). */

const NOW = new Date("2026-06-02T03:05:00Z");

const BRIEF: PrBrief = {
  summary: "Adds a limiter.",
  risks: { risks: [] },
  review_focus: [{ file: "src/a.ts", line: 12, reason: "The limiter." }],
  history: { history: [] },
  intent: null,
  blast: null,
  head_sha: "abc",
  generated_at: "2026-06-01T03:10:00.000Z",
  provider: "openai",
  model: "gpt-4.1",
  usage: { input_tokens: 10, tokens_in: 10, tokens_out: 5, cost_usd: null },
  facts: {
    intent: { status: "used", reason: null },
    blast: { status: "used", reason: null },
    specs: { status: "unavailable", reason: "none", paths: [], missing: [] },
    shortened: [],
    files_omitted: 0,
    dropped: { risk_refs: 0, risks: 0, focus: 0 },
    lines_snapped: 0,
  },
};

function stubFetch(brief: PrBrief | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      const body =
        path === "/pulls/pr1/brief"
          ? { brief, stale: false }
          : path === "/pulls/pr1/intent"
            ? { intent: null }
            : path === "/pulls/pr1/reviews"
              ? []
              : null;
      return new Response(JSON.stringify(body ?? {}), {
        status: body ? 200 : 404,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

function renderOverview(onOpenFile = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider
        locale="en"
        messages={{ brief: briefMessages, blast: blastMessages, prReview: prReviewMessages }}
        now={NOW}
      >
        <OverviewTab
          prId="pr1"
          repoId="repo1"
          repoFullName="acme/payments-api"
          defaultBranch="main"
          prBody="PR description text"
          onOpenFile={onOpenFile}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onOpenFile;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OverviewTab", () => {
  it("AC-7: a focus click calls onOpenFile, and the PR page turns it into tab=diff&file&line in one URL", async () => {
    stubFetch(BRIEF);
    const onOpenFile = renderOverview();
    const focus = await screen.findByRole("region", { name: briefMessages.block.reviewFocus });
    fireEvent.click(within(focus).getByRole("button", { name: /src\/a\.ts:12/ }));
    expect(onOpenFile).toHaveBeenCalledWith("src/a.ts", 12);

    const url = prPageUrl("/repos/repo1/pulls/482", "tab=overview&trace=t1", openFileParams("src/a.ts", 12));
    expect(url).toBe("/repos/repo1/pulls/482?tab=diff&trace=t1&file=src%2Fa.ts&line=12");
    // A file without a line drops a stale `line` from an earlier click.
    expect(prPageUrl("/p", "tab=diff&file=x&line=4", openFileParams("src/b.ts", null))).toBe(
      "/p?tab=diff&file=src%2Fb.ts",
    );
    expect([parseFocusLine("12"), parseFocusLine("0"), parseFocusLine("-3"), parseFocusLine("1e3"), parseFocusLine(null)]).toEqual([
      12,
      null,
      null,
      null,
      null,
    ]);
  });

  it("shows the PR Brief section before the Description", async () => {
    stubFetch(null);
    renderOverview();
    const brief = await screen.findByRole("region", { name: briefMessages.title });
    const description = screen.getByText("PR description text");
    expect(brief.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await screen.findByRole("button", { name: briefMessages.generate })).toBeInTheDocument();
  });
});
