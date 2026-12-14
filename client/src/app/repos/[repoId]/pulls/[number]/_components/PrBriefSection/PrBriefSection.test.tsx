import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, within, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusResponse, PrBrief, PrBriefResponse, ReviewRecord } from "@devdigest/shared";
import briefMessages from "../../../../../../../../messages/en/brief.json";
import blastMessages from "../../../../../../../../messages/en/blast.json";
import prReviewMessages from "../../../../../../../../messages/en/prReview.json";
import { PrBriefSection } from "./PrBriefSection";
import { REASON_CODES } from "./constants";

/** M5 PR Brief section (specs/M5-pr-brief.md) — real hooks over a stubbed fetch, so the GET,
    the POST and the cache update are exercised, not mocked away. */

const m = briefMessages;
const NOW = new Date("2026-06-02T03:05:00Z");

const BRIEF: PrBrief = {
  summary: "Adds rate limiting to the public API endpoints.",
  risks: {
    risks: [
      {
        kind: "security",
        title: "Secret value added to config",
        explanation: "The config change adds a literal key.",
        severity: "high",
        file_refs: ["src/config.ts:12", "src/other.ts"],
      },
      {
        kind: "weird-kind",
        title: "Per-user query in the user list",
        explanation: "A query per user.",
        severity: "medium",
        file_refs: ["src/api/users.ts:45-52"],
      },
    ],
  },
  review_focus: [
    { file: "src/config.ts", line: 12, reason: "Check that no secret is committed." },
    { file: "src/middleware/ratelimit.ts", line: 1, reason: "The limiter itself." },
    { file: "src/api/users.ts", line: 45, reason: "The changed loop." },
  ],
  history: { history: [] },
  intent: null,
  blast: null,
  head_sha: "abc",
  generated_at: "2026-06-01T03:10:00.000Z",
  provider: "openai",
  model: "gpt-4.1",
  usage: { input_tokens: 1450, tokens_in: 1450, tokens_out: 310, cost_usd: 0.0123 },
  facts: {
    intent: { status: "used", reason: null },
    blast: { status: "used", reason: null },
    specs: { status: "used", reason: null, paths: ["docs/a.md"], missing: [] },
    shortened: [],
    files_omitted: 0,
    dropped: { risk_refs: 0, risks: 0, focus: 0 },
    lines_snapped: 0,
  },
};

const BLAST: BlastRadiusResponse = {
  changed_symbols: [],
  downstream: [],
  summary: "no callers",
  degraded: false,
  reason: null,
  indexed_sha: null,
  changed_files: 3,
};

type Reply = { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

/** Answers GET/POST of the brief (plus intent and blast) and records the calls. */
function stubFetch(routes: { get: PrBriefResponse; post?: () => Reply; reviews?: ReviewRecord[] }) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
      calls.push(key);
      let reply: { status?: number; body: unknown } = { status: 404, body: {} };
      if (key === "GET /pulls/pr1/brief") reply = { body: routes.get };
      else if (key === "POST /pulls/pr1/brief" && routes.post) reply = await routes.post();
      else if (key === "GET /pulls/pr1/intent") reply = { body: { intent: null } };
      else if (key === "GET /pulls/pr1/blast") reply = { body: BLAST };
      else if (key === "GET /pulls/pr1/reviews") reply = { body: routes.reviews ?? [] };
      return new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderSection(onOpenFile = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider
        locale="en"
        messages={{ brief: briefMessages, blast: blastMessages, prReview: prReviewMessages }}
        now={NOW}
      >
        <PrBriefSection
          prId="pr1"
          repoId="repo1"
          repoFullName="acme/payments-api"
          defaultBranch="main"
          onOpenFile={onOpenFile}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { onOpenFile, container: view.container };
}

const posts = (calls: string[]) => calls.filter((c) => c === "POST /pulls/pr1/brief");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PrBriefSection", () => {
  it("AC-1: no stored brief → a Generate brief button and no brief content", async () => {
    const calls = stubFetch({ get: { brief: null, stale: false } });
    renderSection();
    expect(await screen.findByRole("button", { name: m.generate })).toBeEnabled();
    expect(screen.getByText(m.empty)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: m.block.riskAreas })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: m.block.reviewFocus })).not.toBeInTheDocument();
    // The Blast Radius map stays on Overview without a brief.
    expect(await screen.findByRole("region", { name: blastMessages.title })).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });

  it("AC-2: Generate sends the POST, shows a skeleton with disabled buttons until it answers, then the brief", async () => {
    const gate = deferred<{ body: unknown }>();
    const calls = stubFetch({ get: { brief: null, stale: false }, post: () => gate.promise });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: m.generate }));

    expect(await screen.findByLabelText(m.generating)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: m.generate })).toBeDisabled();
    expect(posts(calls)).toHaveLength(1);

    gate.resolve({ body: { brief: BRIEF, stale: false } });
    expect(await screen.findByText(BRIEF.summary)).toBeInTheDocument();
    expect(screen.queryByLabelText(m.generating)).not.toBeInTheDocument();

    // Refresh is disabled while its own POST is pending.
    const again = deferred<{ body: unknown }>();
    const calls2 = stubFetch({ get: { brief: BRIEF, stale: false }, post: () => again.promise });
    fireEvent.click(screen.getByRole("button", { name: m.refresh }));
    await waitFor(() => expect(screen.getByRole("button", { name: m.refresh })).toBeDisabled());
    expect(screen.getByLabelText(m.generating)).toBeInTheDocument();
    again.resolve({ body: { brief: { ...BRIEF, summary: "Regenerated." }, stale: false } });
    expect(await screen.findByText("Regenerated.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: m.refresh })).toBeEnabled();
    expect(posts(calls2)).toHaveLength(1);
  });

  it("AC-3: summary, then Intent, Blast radius, Risk areas and Review focus, labelled from brief.json", async () => {
    stubFetch({ get: { brief: BRIEF, stale: false } });
    renderSection();
    await screen.findByText(BRIEF.summary);
    const order = [
      screen.getByRole("region", { name: m.block.summary }),
      screen.getByRole("region", { name: prReviewMessages.intent.title }),
      screen.getByRole("region", { name: blastMessages.title }),
      screen.getByRole("region", { name: m.block.riskAreas }),
      screen.getByRole("region", { name: m.block.reviewFocus }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(within(order[0]!).getByText(m.block.summary)).toBeInTheDocument();
    expect(within(order[3]!).getByText(m.block.riskAreas)).toBeInTheDocument();
    expect(within(order[4]!).getByText(m.block.reviewFocus)).toBeInTheDocument();
    expect(screen.getByText("gpt-4.1 · $0.012 · 1450 → 310 tokens")).toBeInTheDocument();
  });

  it("AC-4: each partial or unavailable source is named with a readable reason; cuts say what was cut", async () => {
    stubFetch({
      get: {
        brief: {
          ...BRIEF,
          facts: {
            ...BRIEF.facts,
            intent: { status: "unavailable", reason: "none" },
            blast: { status: "partial", reason: "index_partial" },
            specs: { status: "partial", reason: "missing", paths: ["docs/a.md"], missing: ["docs/gone.md"] },
            shortened: [
              { source: "documents", detail: "specs/M2-conventions.md cut to 25,443 of 31,532 characters" },
            ],
          },
        },
        stale: false,
      },
    });
    renderSection();
    const note = await screen.findByRole("note");
    const items = within(note).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual([
      m.notice.reason.intent.none,
      m.notice.reason.blast.index_partial,
      "Attached specs: 1 document could not be read: docs/gone.md.",
      "Attached documents: specs/M2-conventions.md cut to 25,443 of 31,532 characters.",
    ]);
    // No raw reason code reaches the reader.
    expect(note).not.toHaveTextContent("(none)");
    expect(note).not.toHaveTextContent("index_partial");
    expect(note).toHaveTextContent(m.notice.shortened);
  });

  it("AC-4: every reason code the server writes has its sentence", () => {
    const reasons = m.notice.reason as Record<string, Record<string, string>>;
    for (const [source, codes] of Object.entries(REASON_CODES)) {
      for (const code of codes) expect(reasons[source]?.[code], `${source}.${code}`).toBeTruthy();
      // …and no sentence is left without a code that reaches it.
      expect(Object.keys(reasons[source] ?? {}).sort()).toEqual([...codes].sort());
    }
  });

  it("AC-4: a reason code the client does not know is still shown, raw", async () => {
    stubFetch({
      get: {
        brief: { ...BRIEF, facts: { ...BRIEF.facts, blast: { status: "unavailable", reason: "new_code" } } },
        stale: false,
      },
    });
    renderSection();
    const note = await screen.findByRole("note");
    expect(within(note).getByRole("listitem")).toHaveTextContent("Blast radius: unavailable (new_code).");
  });

  it("AC-5: each risk shows a coloured severity icon, a text label and its first file reference; no risks → noRisks", async () => {
    stubFetch({ get: { brief: BRIEF, stale: false } });
    const { container } = renderSection();
    const risks = await screen.findByRole("region", { name: m.block.riskAreas });
    const rows = within(risks).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText(m.severity.high)).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Secret value added to config")).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("button", { name: "src/config.ts:12" })).toBeInTheDocument();
    expect(within(rows[0]!).queryByText("src/other.ts")).not.toBeInTheDocument();
    expect(within(rows[1]!).getByText(m.severity.medium)).toBeInTheDocument();
    expect(within(rows[1]!).getByRole("button", { name: "src/api/users.ts:45-52" })).toBeInTheDocument();
    const high = container.querySelector('[data-severity="high"]') as SVGElement;
    expect(high.getAttribute("style")).toContain("var(--crit)");
    const medium = container.querySelector('[data-severity="medium"]') as SVGElement;
    expect(medium.getAttribute("style")).toContain("var(--warn)");

    cleanup();
    stubFetch({ get: { brief: { ...BRIEF, risks: { risks: [] } }, stale: false } });
    renderSection();
    const empty = await screen.findByRole("region", { name: m.block.riskAreas });
    expect(within(empty).getByText(m.noRisks)).toBeInTheDocument();
  });

  it("AC-6: review focus items in stored order as file:line — reason, with the count", async () => {
    stubFetch({ get: { brief: BRIEF, stale: false } });
    renderSection();
    const focus = await screen.findByRole("region", { name: m.block.reviewFocus });
    const items = within(focus).getAllByRole("button");
    expect(items.map((b) => b.textContent)).toEqual([
      "1src/config.ts:12— Check that no secret is committed.",
      "2src/middleware/ratelimit.ts:1— The limiter itself.",
      "3src/api/users.ts:45— The changed loop.",
    ]);
    const heading = within(focus).getByText(m.block.reviewFocus);
    expect(within(heading).getByText("3")).toBeInTheDocument();
  });

  it("AC-15: a failed POST shows the error and Retry while the previous brief stays", async () => {
    const calls = stubFetch({
      get: { brief: BRIEF, stale: false },
      post: () => ({ status: 502, body: { error: { code: "external_service_error", message: "Brief model call failed: boom" } } }),
    });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: m.refresh }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't generate the brief: Brief model call failed: boom");
    expect(screen.getByText(BRIEF.summary)).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: m.retry }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
  });

  it("AC-18: a stored brief renders from GET and no POST is sent", async () => {
    const calls = stubFetch({ get: { brief: BRIEF, stale: false } });
    renderSection();
    expect(await screen.findByText(BRIEF.summary)).toBeInTheDocument();
    expect(screen.queryByText(m.stale)).not.toBeInTheDocument();
    expect(calls).toContain("GET /pulls/pr1/brief");
    expect(posts(calls)).toHaveLength(0);
  });

  it("AC-19: a stale brief shows the badge next to Refresh, keeps the old brief and sends no POST until Refresh", async () => {
    const calls = stubFetch({
      get: { brief: BRIEF, stale: true },
      post: () => ({ body: { brief: BRIEF, stale: false } }),
    });
    renderSection();
    expect(await screen.findByText(m.stale)).toBeInTheDocument();
    expect(screen.getByText(BRIEF.summary)).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: m.refresh }));
    await waitFor(() => expect(screen.queryByText(m.stale)).not.toBeInTheDocument());
    expect(posts(calls)).toHaveLength(1);
  });

  it("AC-24: expanding a risk shows its explanation", async () => {
    stubFetch({ get: { brief: BRIEF, stale: false } });
    renderSection();
    const risks = await screen.findByRole("region", { name: m.block.riskAreas });
    const row = within(risks).getAllByRole("listitem")[0]!;
    expect(within(row).queryByText("The config change adds a literal key.")).not.toBeInTheDocument();
    const toggle = within(row).getByRole("button", { name: m.showExplanation });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(within(row).getByText("The config change adds a literal key.")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: m.hideExplanation })).toHaveAttribute("aria-expanded", "true");
  });

  it("NFR-4: model text with HTML renders as text", async () => {
    const evil = '<img src=x onerror="alert(1)">';
    stubFetch({
      get: {
        brief: {
          ...BRIEF,
          summary: `Summary ${evil}`,
          risks: { risks: [{ ...BRIEF.risks.risks[0]!, title: evil }] },
          review_focus: [{ file: "src/config.ts", line: 12, reason: evil }],
        },
        stale: false,
      },
    });
    const { container } = renderSection();
    expect(await screen.findByText(`Summary ${evil}`)).toBeInTheDocument();
    expect(screen.getByText(evil)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("NFR-6: labelled buttons; focus items and risk refs are buttons whose names hold the path", async () => {
    stubFetch({ get: { brief: BRIEF, stale: false } });
    const { onOpenFile } = renderSection();
    expect(await screen.findByRole("button", { name: m.refresh })).toBeInTheDocument();
    const focus = screen.getByRole("region", { name: m.block.reviewFocus });
    const first = within(focus).getByRole("button", {
      name: "src/config.ts:12 — Check that no secret is committed.",
    });
    expect(first.tagName).toBe("BUTTON");
    fireEvent.click(first);
    expect(onOpenFile).toHaveBeenCalledWith("src/config.ts", 12);
  });

  it("AC-7: clicking a review focus item opens that file and line", async () => {
    stubFetch({
      get: { brief: { ...BRIEF, review_focus: [{ file: "src/a.ts", line: 12, reason: "Here." }] }, stale: false },
    });
    const { onOpenFile } = renderSection();
    const focus = await screen.findByRole("region", { name: m.block.reviewFocus });
    fireEvent.click(within(focus).getByRole("button", { name: /src\/a\.ts:12/ }));
    expect(onOpenFile).toHaveBeenCalledWith("src/a.ts", 12);
  });

  it("AC-23: the latest review's verdict and score sit above the summary; without reviews there is no banner", async () => {
    const review: ReviewRecord = {
      id: "r1",
      pr_id: "pr1",
      agent_id: "a1",
      run_id: "run1",
      agent_name: "General Reviewer",
      kind: "review",
      verdict: "request_changes",
      summary: "Two blockers before merge.",
      score: 61,
      model: "seed",
      created_at: "2026-06-01T03:00:00Z",
      findings: [],
    };
    const older: ReviewRecord = { ...review, id: "r0", verdict: "approve", score: 99, summary: "Older." };
    stubFetch({ get: { brief: BRIEF, stale: false }, reviews: [review, older] });
    renderSection();
    const banner = await screen.findByText("Two blockers before merge.");
    expect(screen.getByText(prReviewMessages.verdict.requestChanges)).toBeInTheDocument();
    expect(screen.getByText("61")).toBeInTheDocument();
    expect(screen.queryByText("Older.")).not.toBeInTheDocument();
    const summary = screen.getByRole("region", { name: m.block.summary });
    expect(banner.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    cleanup();
    stubFetch({ get: { brief: BRIEF, stale: false }, reviews: [] });
    renderSection();
    await screen.findByText(BRIEF.summary);
    expect(screen.queryByText(prReviewMessages.verdict.requestChanges)).not.toBeInTheDocument();
  });

  it("AC-25: clicking a risk's file reference opens it at its first line", async () => {
    stubFetch({
      get: {
        brief: { ...BRIEF, risks: { risks: [{ ...BRIEF.risks.risks[0]!, file_refs: ["src/a.ts:3-5"] }] } },
        stale: false,
      },
    });
    const { onOpenFile } = renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "src/a.ts:3-5" }));
    expect(onOpenFile).toHaveBeenCalledWith("src/a.ts", 3);
  });
});
