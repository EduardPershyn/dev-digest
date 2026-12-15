import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, CiExport, Repo } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/ci.json";
import { ExportWizard } from "../../ExportWizard";

/** SPEC-04 — the wizard's Preview step: the bundle's files, the editable workflow, errors. */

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

const MANIFEST = "name: Security Reviewer\nprovider: openrouter\nmodel: x-ai/grok-4\n";
const SKILL = "# Secrets\nFlag hard-coded keys.\n";
const WORKFLOW = "name: DevDigest review\non:\n  pull_request:\n    types: [opened, synchronize]\n";
const BUNDLE: CiExport = {
  installation: null,
  files: [
    { path: ".devdigest/agents/security-reviewer.yaml", contents: MANIFEST, editable: false, size_bytes: 60 },
    { path: ".devdigest/skills/secrets.md", contents: SKILL, editable: false, size_bytes: 33 },
    { path: ".devdigest/memory.jsonl", contents: "", editable: false, size_bytes: 0 },
    { path: ".github/workflows/devdigest-review.yml", contents: WORKFLOW, editable: true, size_bytes: 80 },
    { path: ".devdigest/runner/index.js", contents: null, editable: false, size_bytes: 1_600_000 },
  ],
  bundle_hash: "hash-1",
  job_name: "devdigest-review",
  pr_url: null,
  zip_base64: null,
  warnings: ["CI calls OpenRouter with model x-ai/grok-4"],
};

type Reply = { status: number; body: unknown };

/** The export route answers a preview with `previewReply` and an install with `installReply`. */
function stubFetch(previewReply: Reply, installReply: Reply = previewReply) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/repos") return Response.json([REPO]);
      if (init?.method === "POST" && path === `/agents/${AGENT.id}/export-ci`) {
        const { action } = JSON.parse(String(init.body)) as { action: string };
        const reply = action === "preview" ? previewReply : installReply;
        return Response.json(reply.body, { status: reply.status });
      }
      return new Response("{}", { status: 404 });
    }),
  );
}

function withProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ ci: messages }}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

async function openPreview() {
  const continueBtn = screen.getByRole("button", { name: m.continue });
  await waitFor(() => expect(continueBtn).toBeEnabled());
  fireEvent.click(continueBtn);
}

const fileButton = (path: string) => screen.getByRole("button", { name: new RegExp(path.replace(/\./g, "\\.")) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ExportWizard · Preview step", () => {
  it("AC-5: lists the files on the left and shows the selected one; only the workflow is editable", async () => {
    stubFetch({ status: 200, body: BUNDLE });
    withProviders(<ExportWizard agent={AGENT} onClose={() => {}} />);
    await openPreview();

    const list = await screen.findByRole("list", { name: m.filesLabel });
    // Every file of the bundle is listed, in the server's order.
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(
      BUNDLE.files.map((f) => `${f.path}${f.editable ? m.editable : m.readOnly}`),
    );
    // The workflow is the only file marked editable.
    expect(within(fileButton(".github/workflows/devdigest-review.yml")).getByText(m.editable)).toBeInTheDocument();
    expect(within(list).getAllByText(m.editable)).toHaveLength(1);
    // The preview's warnings are shown.
    expect(screen.getByRole("status")).toHaveTextContent("CI calls OpenRouter with model x-ai/grok-4");

    // The first file (the manifest) is shown read-only on the right; nothing is editable.
    expect(screen.getByLabelText(".devdigest/agents/security-reviewer.yaml")).toHaveTextContent("provider: openrouter");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    // A skill is shown as read-only text.
    fireEvent.click(fileButton(".devdigest/skills/secrets.md"));
    expect(screen.getByLabelText(".devdigest/skills/secrets.md")).toHaveTextContent("Flag hard-coded keys.");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // An empty memory file says so.
    fireEvent.click(fileButton(".devdigest/memory.jsonl"));
    expect(screen.getByLabelText(".devdigest/memory.jsonl")).toHaveTextContent(m.emptyFile);
    // The built runner is shown by its size, not its contents.
    fireEvent.click(fileButton(".devdigest/runner/index.js"));
    expect(screen.getByText(m.runnerFile.replace("{kb}", "1563"))).toBeInTheDocument();

    // The workflow opens in an editable text area holding the generated text, and accepts an edit.
    fireEvent.click(fileButton(".github/workflows/devdigest-review.yml"));
    const editor = screen.getByRole("textbox", { name: ".github/workflows/devdigest-review.yml" });
    expect(editor).toHaveValue(WORKFLOW);
    fireEvent.change(editor, { target: { value: `${WORKFLOW}# reviewed\n` } });
    expect(editor).toHaveValue(`${WORKFLOW}# reviewed\n`);
    // The edit survives switching to another file and back.
    fireEvent.click(fileButton(".devdigest/memory.jsonl"));
    fireEvent.click(fileButton(".github/workflows/devdigest-review.yml"));
    expect(screen.getByRole("textbox", { name: ".github/workflows/devdigest-review.yml" })).toHaveValue(
      `${WORKFLOW}# reviewed\n`,
    );
  });

  it("AC-13: a workflow rejected on install goes back to Preview with the broken rule and the reason", async () => {
    const reason = "uses: actions/checkout@v4 is not pinned to a 40-character commit SHA";
    stubFetch({ status: 200, body: BUNDLE }, { status: 422, body: { error: { code: "validation_error", message: reason, details: { rule: "unpinned_action" } } } });
    withProviders(<ExportWizard agent={AGENT} onClose={() => {}} />);
    await openPreview();

    // Edit the workflow by hand, then go through Configure to Install and open a PR.
    await screen.findByRole("list", { name: m.filesLabel });
    fireEvent.click(fileButton(".github/workflows/devdigest-review.yml"));
    const unpinned = WORKFLOW.replace("types", "uses: actions/checkout@v4\n    types");
    fireEvent.change(screen.getByRole("textbox", { name: ".github/workflows/devdigest-review.yml" }), {
      target: { value: unpinned },
    });
    fireEvent.click(screen.getByRole("button", { name: m.continue }));
    fireEvent.click(screen.getByRole("button", { name: m.continue }));
    fireEvent.click(await screen.findByRole("button", { name: m.install }));

    // The wizard returns to Preview and announces the rule and the server's reason.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      m.ruleRejected.replace("{rule}", "unpinned_action").replace("{message}", reason),
    );
    expect(screen.getByRole("list", { name: m.filesLabel })).toBeInTheDocument();
    // The hand edit is kept so it can be fixed.
    fireEvent.click(fileButton(".github/workflows/devdigest-review.yml"));
    const editor = screen.getByRole("textbox", { name: ".github/workflows/devdigest-review.yml" });
    expect(editor).toHaveValue(unpinned);
    // Fixing the workflow clears the rejection.
    fireEvent.change(editor, { target: { value: WORKFLOW } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a failed preview shows the server's reason, e.g. the runner build command (AC-4a)", async () => {
    const reason = "The CI runner is not built. Run: cd agent-runner && pnpm install && pnpm build";
    stubFetch({ status: 503, body: { error: { code: "ci_runner_missing", message: reason } } });
    withProviders(<ExportWizard agent={AGENT} onClose={() => {}} />);
    await openPreview();

    // The reason, with the build command, is shown and no file is listed.
    expect(await screen.findByRole("alert")).toHaveTextContent(m.previewError.replace("{message}", reason));
    expect(screen.queryByRole("list", { name: m.filesLabel })).not.toBeInTheDocument();
    // The user cannot continue without a bundle.
    expect(screen.getByRole("button", { name: m.continue })).toBeDisabled();
  });
});
