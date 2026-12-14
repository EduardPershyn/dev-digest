import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalCaseDetail, EvalExpectation } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/eval.json";
import { CaseView } from "./CaseView";

/** M6 (SPEC-03) Evals tab — one case: diff snapshot, expectations, edit / confirm / delete,
    over a stubbed fetch whose GET answers follow the mutations (so refetches are real). */

const m = messages.evalsTab.case;

const MUST_FIND: EvalExpectation = {
  id: "e1",
  case_id: "c1",
  kind: "must_find",
  status: "confirmed",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  title: "Hardcoded Stripe secret key",
  severity: "CRITICAL",
  finding_kind: "secret_leak",
  source: "finding",
  source_finding_id: "f1",
};

const DRAFT: EvalExpectation = {
  ...MUST_FIND,
  id: "e2",
  kind: "must_not_flag",
  status: "draft",
  file: "src/log.ts",
  start_line: 3,
  end_line: 4,
  title: "Logging is fine here",
  severity: "SUGGESTION",
  finding_kind: "finding",
  source_finding_id: null,
};

const DIFF = 'diff --git a/src/page.html b/src/page.html\n+<script>alert("x")</script>';

function detail(expectations: EvalExpectation[]): EvalCaseDetail {
  return {
    id: "c1",
    agent_id: "a1",
    name: "acme/shop#482@abc1234",
    source_pr: { id: "pr1", number: 482, repo_full_name: "acme/shop" },
    head_sha: "abc1234",
    must_find_count: 1,
    must_not_flag_count: 0,
    has_draft: expectations.some((e) => e.status === "draft"),
    created_at: "2026-12-10T10:00:00Z",
    diff: DIFF,
    pr_description: "Adds Stripe.",
    expectations,
  };
}

type Call = { method: string; path: string; body: unknown };
type Handler = (call: Call) => { status: number; body?: unknown };

function stubApi(handler: Handler) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = {
        method: init?.method ?? "GET",
        path: new URL(url).pathname,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      const r = handler(call);
      return r.status === 204
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

function renderView(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ eval: messages }}>
        <CaseView caseId="c1" onClose={onClose} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

const rowOf = (title: string) => screen.getByText(title).closest("tr")!;
const envelope = (code: string, message: string) => ({ error: { code, message } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CaseView", () => {
  it("AC-10: shows the diff snapshot as text and every expectation with kind, file, lines, title, status and source", async () => {
    stubApi(() => ({ status: 200, body: detail([MUST_FIND, DRAFT]) }));
    renderView();

    // The diff, including markup, is shown as plain text — never parsed as HTML.
    const diff = await screen.findByText(/alert\("x"\)/);
    expect(diff.tagName).toBe("PRE");
    expect(diff).toHaveTextContent('<script>alert("x")</script>');
    expect(document.querySelector("script")).toBeNull();

    const found = rowOf(MUST_FIND.title);
    // Each expectation row carries its kind, file, line range, status and source.
    expect(within(found).getByText(messages.fromFinding.kinds.must_find)).toBeInTheDocument();
    expect(within(found).getByText("src/config.ts")).toBeInTheDocument();
    expect(within(found).getByText("11")).toBeInTheDocument();
    expect(within(found).getByText(m.statusConfirmed)).toBeInTheDocument();
    expect(within(found).getByText(m.sourceFinding)).toBeInTheDocument();

    const draft = rowOf(DRAFT.title);
    expect(within(draft).getByText(messages.fromFinding.kinds.must_not_flag)).toBeInTheDocument();
    expect(within(draft).getByText("3–4")).toBeInTheDocument();
    expect(within(draft).getByText(m.statusDraft)).toBeInTheDocument();
    // EC-7: the source finding was deleted.
    expect(within(draft).getByText(messages.evalsTab.sourceDeleted)).toBeInTheDocument();
  });

  it("AC-10: edits an expectation's kind, lines and title, and deletes an expectation", async () => {
    let current = [MUST_FIND, DRAFT];
    const calls = stubApi(({ method, path, body }) => {
      if (method === "PATCH" && path === "/eval-expectations/e1") {
        current = current.map((e) => (e.id === "e1" ? { ...e, ...(body as object) } : e));
        return { status: 200, body: current[0] };
      }
      if (method === "DELETE" && path === "/eval-expectations/e2") {
        current = current.filter((e) => e.id !== "e2");
        return { status: 204 };
      }
      return { status: 200, body: detail(current) };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderView();

    await screen.findByText(MUST_FIND.title);
    fireEvent.click(within(rowOf(MUST_FIND.title)).getByRole("button", { name: messages.evalsTab.edit }));
    fireEvent.change(screen.getByLabelText(m.columns.kind), { target: { value: "must_not_flag" } });
    fireEvent.change(screen.getByLabelText(m.endLine), { target: { value: "13" } });
    fireEvent.change(screen.getByLabelText(m.columns.title), { target: { value: "Live key in config" } });
    fireEvent.click(screen.getByRole("button", { name: m.save }));

    // The edit is sent as a patch of the expectation.
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
      kind: "must_not_flag",
      file: "src/config.ts",
      start_line: 11,
      end_line: 13,
      title: "Live key in config",
    });
    // After the refetch the row shows the new values.
    expect(await screen.findByText("Live key in config")).toBeInTheDocument();
    expect(within(rowOf("Live key in config")).getByText("11–13")).toBeInTheDocument();

    fireEvent.click(within(rowOf(DRAFT.title)).getByRole("button", { name: messages.evalsTab.delete }));
    // Deleting asks first, then removes the row.
    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(DRAFT.title)).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/eval-expectations/e2")).toBe(true);
  });

  it("AC-10: deletes the whole case after a confirmation and closes the view", async () => {
    const calls = stubApi(({ method }) => (method === "DELETE" ? { status: 204 } : { status: 200, body: detail([MUST_FIND]) }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onClose = renderView();

    await screen.findByText(MUST_FIND.title);
    fireEvent.click(screen.getByRole("button", { name: m.deleteCase }));

    // The case is deleted and the view closes.
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/eval-cases/c1")).toBe(true);
  });

  it("AC-6: Confirm on a draft posts the confirmation and the Draft label goes away after the refetch", async () => {
    let confirmed = false;
    const calls = stubApi(({ method, path }) => {
      if (method === "POST" && path === "/eval-expectations/e2/confirm") {
        confirmed = true;
        return { status: 200, body: {} };
      }
      return { status: 200, body: detail([MUST_FIND, confirmed ? { ...DRAFT, status: "confirmed" } : DRAFT]) };
    });
    renderView();

    await screen.findByText(DRAFT.title);
    // Only the draft offers Confirm.
    expect(within(rowOf(MUST_FIND.title)).queryByRole("button", { name: m.confirm })).not.toBeInTheDocument();
    fireEvent.click(within(rowOf(DRAFT.title)).getByRole("button", { name: m.confirm }));

    // The confirmation is posted for that expectation.
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/eval-expectations/e2/confirm")).toBe(true));
    // After the refetch the expectation is confirmed: no Draft label, no Confirm.
    await waitFor(() => expect(within(rowOf(DRAFT.title)).queryByText(m.statusDraft)).not.toBeInTheDocument());
    expect(within(rowOf(DRAFT.title)).getByText(m.statusConfirmed)).toBeInTheDocument();
    expect(within(rowOf(DRAFT.title)).queryByRole("button", { name: m.confirm })).not.toBeInTheDocument();
  });

  it("AC-12: an empty name is rejected in place, and a 409 or 422 from the server shows inline on the name", async () => {
    let reply = { status: 409, body: envelope("conflict", 'An eval case named "stripe-key" already exists') };
    const calls = stubApi(({ method }) => (method === "PATCH" ? reply : { status: 200, body: detail([MUST_FIND]) }));
    renderView();

    const name = await screen.findByLabelText(m.name);
    fireEvent.change(name, { target: { value: "   " } });
    // An empty name cannot be saved.
    expect(screen.getByText(m.nameRequired)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: m.rename })).toBeDisabled();

    fireEvent.change(name, { target: { value: "stripe-key" } });
    fireEvent.click(screen.getByRole("button", { name: m.rename }));
    // A name used by another case of the agent comes back as 409, shown on the name.
    expect(await screen.findByRole("alert")).toHaveTextContent('An eval case named "stripe-key" already exists');
    expect(name).toHaveAccessibleDescription('An eval case named "stripe-key" already exists');

    reply = { status: 422, body: envelope("validation_error", "name: String must contain at least 1 character(s)") };
    fireEvent.change(name, { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: m.rename }));
    // A 422 is shown the same way.
    expect(await screen.findByText("name: String must contain at least 1 character(s)")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2);
  });
});
