import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, within, fireEvent, act } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadiusResponse, DownstreamImpact } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/blast.json";
import briefMessages from "../../../../../../../../messages/en/brief.json";
import { OverviewTab } from "../OverviewTab";
import { BlastRadius } from "./BlastRadius";
import { INITIAL_OPEN_GROUPS } from "./constants";

/** M4 blast radius — real hooks over a stubbed fetch, so the paths, the cache and the resync
    poll are exercised, not mocked away. */

const SHA = "c".repeat(40);
const REPO = "acme/payments-api";

const MAP: BlastRadiusResponse = {
  changed_symbols: [
    { name: "rateLimit", file: "src/limiter.ts", kind: "function" },
    { name: "resetLimits", file: "src/limiter.ts", kind: "function" },
    { name: "LimitOptions", file: "src/limiter.ts", kind: "interface" },
  ],
  downstream: [
    {
      symbol: "rateLimit",
      callers: [
        { name: "publicRoutes", file: "src/routes/public.ts", line: 14 },
        { name: "adminRoutes", file: "src/routes/[id]/admin.ts", line: 9 },
      ],
      endpoints_affected: ["GET /v1/charges", "POST /v1/charges"],
      crons_affected: ["0 3 * * *"],
    },
    {
      symbol: "resetLimits",
      callers: [{ name: "nightly", file: "src/jobs/nightly.ts", line: 22 }],
      endpoints_affected: ["GET /v1/charges"],
      crons_affected: ["0 3 * * *"],
    },
  ],
  summary: "3 changed symbols · 3 callers · 2 endpoints · 1 cron",
  degraded: false,
  reason: null,
  indexed_sha: SHA,
  changed_files: 1,
};

const PARTIAL: BlastRadiusResponse = { ...MAP, degraded: true, reason: "index_partial" };
const NO_DATA: BlastRadiusResponse = {
  ...MAP,
  changed_symbols: [],
  downstream: [],
  degraded: true,
  reason: "no_data",
  indexed_sha: null,
};

const BLAST = "GET /pulls/pr1/blast";
const STATE = "GET /repos/repo1/index-state";
const RESYNC = "POST /repos/repo1/resync";

type Reply = { status?: number; body: unknown };
type Routes = Record<string, Reply | (() => Reply)>;

/** Answers from `routes` (mutable, so a test can change a reply later); records the calls. */
function stubFetch(routes: Routes): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
      calls.push(key);
      const route = routes[key] ?? { status: 404, body: {} };
      const { status = 200, body } = typeof route === "function" ? route() : route;
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

function renderUi(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast: messages, brief: briefMessages }}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

function renderBlock(props: Partial<React.ComponentProps<typeof BlastRadius>> = {}) {
  renderUi(
    <BlastRadius prId="pr1" repoId="repo1" repoFullName={REPO} defaultBranch="main" {...props} />,
  );
}

const groupButton = (symbol: string) =>
  screen.findByRole("button", { name: new RegExp(`^${symbol} \\d+ callers?$`) });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BlastRadius on the Overview tab", () => {
  const overview = (prBody: string | null) => (
    <OverviewTab
      prId="pr1"
      repoId="repo1"
      repoFullName={REPO}
      defaultBranch="main"
      prBody={prBody}
      onOpenFile={() => undefined}
    />
  );

  it("comes before the description, and is there without one", async () => {
    stubFetch({ [BLAST]: { body: MAP } });
    renderUi(overview("PR description text"));
    const block = screen.getByRole("region", { name: messages.title });
    const description = screen.getByText("PR description text");
    expect(block.compareDocumentPosition(description)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    cleanup();
    renderUi(overview(null));
    expect(await screen.findByText("3 changed symbols")).toBeInTheDocument();
    expect(screen.queryByText("Description")).not.toBeInTheDocument();
  });
});

describe("BlastRadius list", () => {
  it("shows counts equal to the list, and one group per symbol in the order of the API", async () => {
    stubFetch({ [BLAST]: { body: MAP } });
    renderBlock();

    // The same numbers as `summary`: endpoints and crons are distinct over all groups.
    for (const text of MAP.summary.split(" · ")) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    const groups = screen.getAllByRole("button");
    expect(groups.map((b) => b.textContent)).toEqual([
      "rateLimit 2 callers",
      "resetLimits 1 caller",
    ]);
    expect(screen.getByText("publicRoutes")).toBeInTheDocument();
    expect(screen.getByText("1 more changed symbol has no callers.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps endpoints and crons in separate rows below the callers", async () => {
    stubFetch({ [BLAST]: { body: { ...MAP, downstream: [MAP.downstream[0]] } } });
    renderBlock();
    const endpoints = await screen.findByRole("group", { name: messages.endpoints });
    const crons = screen.getByRole("group", { name: messages.crons });
    expect(within(endpoints).getByText("GET /v1/charges")).toBeInTheDocument();
    expect(within(endpoints).getByText("POST /v1/charges")).toBeInTheDocument();
    expect(within(endpoints).queryByText("0 3 * * *")).not.toBeInTheDocument();
    expect(within(crons).getByText("0 3 * * *")).toBeInTheDocument();
    const follows = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(screen.getByRole("list").compareDocumentPosition(endpoints)).toBe(follows);
    expect(endpoints.compareDocumentPosition(crons)).toBe(follows);
  });

  it("collapses and expands a group; only the first groups start open", async () => {
    const group = MAP.downstream[0]!;
    const many: DownstreamImpact[] = Array.from({ length: INITIAL_OPEN_GROUPS + 1 }, (_, i) => ({
      ...group,
      symbol: `sym${i}`,
    }));
    stubFetch({ [BLAST]: { body: { ...MAP, downstream: many } } });
    renderBlock();

    const first = await groupButton("sym0");
    const last = await groupButton(`sym${INITIAL_OPEN_GROUPS}`);
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(last).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("list")).toHaveLength(INITIAL_OPEN_GROUPS);

    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("list")).toHaveLength(INITIAL_OPEN_GROUPS - 1);

    fireEvent.click(first);
    fireEvent.click(last);
    expect(last).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("list")).toHaveLength(INITIAL_OPEN_GROUPS + 1);
  });

  it("links a caller to its line at the indexed commit, in a new tab", async () => {
    stubFetch({ [BLAST]: { body: MAP } });
    renderBlock();
    const link = await screen.findByRole("link", { name: "src/routes/public.ts:14" });
    expect(link).toHaveAttribute(
      "href",
      `https://github.com/${REPO}/blob/${SHA}/src/routes/public.ts#L14`,
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: "src/routes/[id]/admin.ts:9" })).toHaveAttribute(
      "href",
      `https://github.com/${REPO}/blob/${SHA}/src/routes/%5Bid%5D/admin.ts#L9`,
    );
  });

  it("links to the default branch without an indexed commit; plain text without a repo", async () => {
    stubFetch({ [BLAST]: { body: { ...MAP, indexed_sha: null } } });
    renderBlock();
    expect(await screen.findByRole("link", { name: "src/routes/public.ts:14" })).toHaveAttribute(
      "href",
      `https://github.com/${REPO}/blob/main/src/routes/public.ts#L14`,
    );

    cleanup();
    renderBlock({ repoFullName: null });
    expect(await screen.findByText("src/routes/public.ts:14")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("BlastRadius states", () => {
  it("loading, then a failed request with a retry that recovers", async () => {
    const routes: Routes = {
      [BLAST]: { status: 500, body: { error: { code: "internal", message: "Boom" } } },
    };
    stubFetch(routes);
    renderBlock();
    expect(screen.getByLabelText(messages.loading)).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the blast radius: Boom",
    );

    routes[BLAST] = { body: MAP };
    fireEvent.click(screen.getByRole("button", { name: messages.retry }));
    expect(await screen.findByText("3 changed symbols")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("no stored files", async () => {
    stubFetch({
      [BLAST]: { body: { ...MAP, changed_symbols: [], downstream: [], changed_files: 0 } },
    });
    renderBlock();
    expect(await screen.findByText(messages.noFiles)).toBeInTheDocument();
    expect(screen.queryByText(/changed symbol/)).not.toBeInTheDocument();
  });

  it("no changed symbols in the index", async () => {
    stubFetch({ [BLAST]: { body: { ...MAP, changed_symbols: [], downstream: [] } } });
    renderBlock();
    expect(await screen.findByText(messages.noSymbols)).toBeInTheDocument();
    expect(screen.getByText("0 changed symbols")).toBeInTheDocument();
  });

  it("changed symbols without callers", async () => {
    stubFetch({ [BLAST]: { body: { ...MAP, downstream: [] } } });
    renderBlock();
    expect(
      await screen.findByText("3 changed symbols, no downstream callers found."),
    ).toBeInTheDocument();
    expect(screen.getByText("0 callers")).toBeInTheDocument();
  });

  it("an incomplete index: its own status with the reason, above the list", async () => {
    stubFetch({ [BLAST]: { body: PARTIAL } });
    renderBlock();
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(messages.degraded.title);
    expect(status).toHaveTextContent(messages.degraded.reason.index_partial);
    expect(status.compareDocumentPosition(await groupButton("rateLimit"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(screen.queryByText(/has no callers|have no callers/)).not.toBeInTheDocument();
  });

  it.each(["flag_off", "index_failed", "index_partial", "repo_too_large", "no_data"] as const)(
    "an incomplete index (%s) never claims that there are no callers",
    async (reason) => {
      for (const changed_symbols of [MAP.changed_symbols, []]) {
        stubFetch({ [BLAST]: { body: { ...NO_DATA, changed_symbols, reason } } });
        renderBlock();
        expect(await screen.findByRole("status")).toHaveTextContent(
          messages.degraded.reason[reason],
        );
        expect(document.body.textContent).not.toMatch(/no (downstream )?callers|0 callers/);
        cleanup();
      }
    },
  );
});

describe("BlastRadius resync", () => {
  const at = (updatedAt: string) => ({
    body: { status: "partial", filesIndexed: 1, filesSkipped: 0, lastIndexedSha: SHA, updatedAt },
  });
  const BEFORE = at("2026-12-01T10:00:00.000Z");
  const AFTER = at("2026-12-01T10:05:00.000Z");
  const ACCEPTED = { status: 202, body: { status: "accepted", jobId: "j1" } };
  const button = () => screen.findByRole("button", { name: messages.resync.button });
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it("sends the POST and refetches the map once the index moved", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const routes: Routes = { [BLAST]: { body: PARTIAL }, [STATE]: BEFORE, [RESYNC]: ACCEPTED };
    const calls = stubFetch(routes);
    renderBlock();
    fireEvent.click(await button());

    expect(await screen.findByRole("button", { name: messages.resync.pending })).toBeDisabled();
    await advance(5_000);
    // Not moved yet: still polling, the map was not refetched.
    expect(calls.filter((c) => c === RESYNC)).toHaveLength(1);
    expect(calls.indexOf(STATE)).toBeLessThan(calls.indexOf(RESYNC));
    expect(calls.filter((c) => c === BLAST)).toHaveLength(1);
    expect(screen.getByRole("button", { name: messages.resync.pending })).toBeDisabled();

    // One failed poll does not end the wait.
    routes[STATE] = { status: 500, body: {} };
    await advance(2_000);
    routes[STATE] = AFTER;
    routes[BLAST] = { body: MAP };
    await advance(2_000);
    expect(calls.filter((c) => c === BLAST)).toHaveLength(2);
    // The new map is complete, so the status and the button are gone.
    expect(screen.queryByText(messages.degraded.title)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /resync/i })).not.toBeInTheDocument();
  });

  it("keeps the status when the index stays partial", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const routes: Routes = { [BLAST]: { body: PARTIAL }, [STATE]: BEFORE, [RESYNC]: ACCEPTED };
    const calls = stubFetch(routes);
    renderBlock();
    fireEvent.click(await button());
    await screen.findByRole("button", { name: messages.resync.pending });
    routes[STATE] = AFTER;
    await advance(2_000);
    expect(calls.filter((c) => c === BLAST)).toHaveLength(2);
    expect(await button()).toBeEnabled();
    expect(screen.getByText(messages.degraded.title)).toBeInTheDocument();
    expect(screen.queryByText(messages.resync.timeout)).not.toBeInTheDocument();
  });

  it("gives up after a minute with a message, and refetches the map", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = stubFetch({ [BLAST]: { body: PARTIAL }, [STATE]: BEFORE, [RESYNC]: ACCEPTED });
    renderBlock();
    fireEvent.click(await button());
    await screen.findByRole("button", { name: messages.resync.pending });
    await advance(50_000);
    expect(screen.queryByText(messages.resync.timeout)).not.toBeInTheDocument();
    await advance(12_000);
    expect(screen.getByText(messages.resync.timeout)).toBeInTheDocument();
    expect(calls.filter((c) => c === BLAST)).toHaveLength(2);
    expect(await button()).toBeEnabled();
  });

  it("shows the error of a failed POST and does not poll", async () => {
    const calls = stubFetch({
      [BLAST]: { body: PARTIAL },
      [STATE]: BEFORE,
      [RESYNC]: { status: 500, body: { error: { code: "internal", message: "Queue is down" } } },
    });
    renderBlock();
    fireEvent.click(await button());
    expect(await screen.findByRole("alert")).toHaveTextContent("Resync failed: Queue is down");
    expect(calls).toEqual([BLAST, STATE, RESYNC]);
    expect(await button()).toBeEnabled();
  });

  it("is not offered while indexing is switched off, or on a complete index", async () => {
    stubFetch({ [BLAST]: { body: { ...PARTIAL, reason: "flag_off" } } });
    renderBlock();
    expect(await screen.findByRole("status")).toHaveTextContent(messages.degraded.reason.flag_off);
    expect(screen.queryByRole("button", { name: messages.resync.button })).not.toBeInTheDocument();

    cleanup();
    stubFetch({ [BLAST]: { body: MAP } });
    renderBlock();
    await groupButton("rateLimit");
    expect(screen.queryByRole("button", { name: messages.resync.button })).not.toBeInTheDocument();
  });
});
