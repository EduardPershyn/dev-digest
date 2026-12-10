import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalCaseSaveResult, EvalCaseTarget, FindingRecord } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/eval.json";
import { EvalCaseDialog } from "./EvalCaseDialog";

/** M6 (SPEC-03) Turn-into-eval-case dialog — real hooks over a stubbed fetch, so the
    GET preview, the POST body and the error envelopes are exercised end to end. */

const m = messages.fromFinding;

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 12,
  rationale: "A live key is committed.",
  suggestion: null,
  confidence: 0.95,
  kind: "secret_leak",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: "2026-12-10T09:00:00Z",
  dismissed_at: null,
};

const NEW_CASE: EvalCaseTarget = {
  finding_id: "f1",
  existing_case: null,
  suggested_name: "acme/shop#482@abc1234",
  already_in: null,
};

function saveResult(name: string): EvalCaseSaveResult {
  return {
    case: {
      id: "c1",
      agent_id: "a1",
      name,
      source_pr: { id: "pr1", number: 482, repo_full_name: "acme/shop" },
      head_sha: "abc1234",
      must_find_count: 1,
      must_not_flag_count: 0,
      has_draft: false,
      created_at: "2026-12-10T10:00:00Z",
      diff: "diff --git a/src/config.ts b/src/config.ts",
      pr_description: null,
      expectations: [],
    },
    expectation_id: "e1",
    dataset_version: 1,
  };
}

type Route = { method: string; path: string; status?: number; body: unknown };
type Call = { method: string; path: string; body: unknown };

function stubFetch(routes: Route[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = new URL(url).pathname;
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const r = routes.find((x) => x.method === method && x.path === path);
      if (!r) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

function renderDialog(finding: FindingRecord = FINDING, onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ eval: messages }}>
        <EvalCaseDialog finding={finding} agentId="a1" onClose={onClose} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

const GET_TARGET = (body: EvalCaseTarget): Route => ({ method: "GET", path: "/findings/f1/eval-case", body });
const POST_SAVE = (status: number, body: unknown): Route => ({
  method: "POST",
  path: "/findings/f1/eval-case",
  status,
  body,
});
const saveBtn = () => screen.getByRole("button", { name: m.save });
const envelope = (code: string, message: string, details?: unknown) => ({ error: { code, message, details } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EvalCaseDialog", () => {
  it("AC-2: prefills an accepted finding as must_find for a new case and saves nothing before Save", async () => {
    const calls = stubFetch([GET_TARGET(NEW_CASE), POST_SAVE(201, saveResult(NEW_CASE.suggested_name))]);
    renderDialog();

    // The new case's editable name is the server's suggestion.
    expect(await screen.findByDisplayValue(NEW_CASE.suggested_name)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    // An accepted finding becomes a must_find expectation.
    expect(within(dialog).getByRole("combobox")).toHaveValue("must_find");
    // File, lines and title come from the finding.
    expect(within(dialog).getByDisplayValue("src/config.ts")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(m.startLine)).toHaveValue(11);
    expect(within(dialog).getByLabelText(m.endLine)).toHaveValue(12);
    expect(within(dialog).getByDisplayValue("Hardcoded Stripe secret key")).toBeInTheDocument();
    // The finding's severity is shown.
    expect(within(dialog).getByText("Critical")).toBeInTheDocument();
    // Opening and reviewing the dialog only read the preview: nothing is stored yet.
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /findings/f1/eval-case"]);

    fireEvent.change(within(dialog).getByDisplayValue(NEW_CASE.suggested_name), { target: { value: "stripe-key" } });
    fireEvent.click(saveBtn());

    // Save posts the reviewed expectation and the edited case name.
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      kind: "must_find",
      file: "src/config.ts",
      start_line: 11,
      end_line: 12,
      title: "Hardcoded Stripe secret key",
      severity: "CRITICAL",
      case_name: "stripe-key",
    });
  });

  it("AC-2: a dismissed finding joining the PR's existing case is a must_not_flag draft without a name field", async () => {
    const calls = stubFetch([
      GET_TARGET({ ...NEW_CASE, existing_case: { id: "c1", name: "acme/shop#482@abc1234" } }),
      POST_SAVE(201, saveResult("acme/shop#482@abc1234")),
    ]);
    renderDialog({ ...FINDING, accepted_at: null, dismissed_at: "2026-12-10T09:00:00Z" });

    // The case it joins is named, not editable.
    expect(await screen.findByText("Joins case acme/shop#482@abc1234")).toBeInTheDocument();
    expect(screen.queryByLabelText(m.caseName)).not.toBeInTheDocument();
    // A dismissed finding becomes a must_not_flag expectation, saved as a draft.
    expect(screen.getByRole("combobox")).toHaveValue("must_not_flag");
    expect(screen.getByText(m.draftHint)).toBeInTheDocument();

    fireEvent.click(saveBtn());

    // No case_name is sent when joining an existing case.
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
    expect(calls.find((c) => c.method === "POST")?.body).not.toHaveProperty("case_name");
    // The saved state says it is a draft.
    expect(await screen.findByText("Saved as a draft in case acme/shop#482@abc1234.")).toBeInTheDocument();
  });

  it("AC-7: a finding already in a case shows that case's name instead of Save", async () => {
    stubFetch([GET_TARGET({ ...NEW_CASE, already_in: { case_id: "c9", case_name: "stripe-key" } })]);
    renderDialog();

    // The preview names the case that already holds the finding.
    expect(await screen.findByText("This finding is already in case stripe-key.")).toBeInTheDocument();
    // There is no second Save.
    expect(screen.queryByRole("button", { name: m.save })).not.toBeInTheDocument();
  });

  it("AC-7: a 409 on Save (double submit) switches to the name of the case that holds it", async () => {
    stubFetch([
      GET_TARGET(NEW_CASE),
      POST_SAVE(409, envelope("conflict", "Finding is already an eval expectation", { case_name: "stripe-key" })),
    ]);
    renderDialog();
    await screen.findByDisplayValue(NEW_CASE.suggested_name);

    fireEvent.click(saveBtn());

    // The 409's case_name replaces the form and its Save.
    expect(await screen.findByText("This finding is already in case stripe-key.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: m.save })).not.toBeInTheDocument();
  });

  it("AC-8: start after end is flagged before any request, and a 422 reason shows next to the lines", async () => {
    const calls = stubFetch([
      GET_TARGET(NEW_CASE),
      POST_SAVE(422, envelope("validation_error", "Lines 11-12 are outside every hunk of src/config.ts")),
    ]);
    renderDialog();
    await screen.findByDisplayValue(NEW_CASE.suggested_name);

    fireEvent.change(screen.getByLabelText(m.startLine), { target: { value: "20" } });
    // Start > end is rejected in the dialog itself, next to the lines, and Save is disabled.
    expect(screen.getByRole("alert")).toHaveTextContent(m.lineOrder);
    expect(screen.getByLabelText(m.endLine)).toHaveAccessibleDescription(m.lineOrder);
    expect(saveBtn()).toBeDisabled();
    // Nothing was posted.
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText(m.startLine), { target: { value: "11" } });
    fireEvent.click(saveBtn());

    // The server's reason is shown with the line fields, which are marked invalid.
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Lines 11-12 are outside every hunk of src/config.ts");
    expect(screen.getByLabelText(m.startLine)).toHaveAccessibleDescription(alert.textContent ?? "");
    expect(screen.getByLabelText(m.endLine)).toHaveAttribute("aria-invalid", "true");
  });

  it("AC-8a: a 413 for an oversized diff shows the cap message inline", async () => {
    stubFetch([
      GET_TARGET(NEW_CASE),
      POST_SAVE(413, envelope("payload_too_large", "The PR diff is larger than the 256 KB eval snapshot cap")),
    ]);
    renderDialog();
    await screen.findByDisplayValue(NEW_CASE.suggested_name);

    fireEvent.click(saveBtn());

    // The cap is stated and the form stays open for another try.
    expect(await screen.findByRole("alert")).toHaveTextContent("The PR diff is larger than the 256 KB eval snapshot cap");
    expect(saveBtn()).toBeInTheDocument();
  });

  it("G-7: after saving, the dialog links to the agent's Evals tab", async () => {
    stubFetch([GET_TARGET(NEW_CASE), POST_SAVE(201, saveResult(NEW_CASE.suggested_name))]);
    renderDialog();
    await screen.findByDisplayValue(NEW_CASE.suggested_name);

    fireEvent.click(saveBtn());

    // The saved state names the case and opens the agent's Evals tab.
    expect(await screen.findByText(`Saved to case ${NEW_CASE.suggested_name}.`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: m.openEvals })).toHaveAttribute("href", "/agents/a1?tab=evals");
  });

  it("NFR-6: focus moves into the dialog on open and Escape closes it", async () => {
    stubFetch([GET_TARGET(NEW_CASE)]);
    const onClose = renderDialog();
    await screen.findByDisplayValue(NEW_CASE.suggested_name);

    // The first field of the dialog has focus once the form is shown.
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole("combobox")).toHaveFocus();

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    // Escape asks the opener to close the dialog.
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
