import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, CiExport, CiExportInputBody, Repo } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/ci.json";
import { ExportWizard } from "../../ExportWizard";

/** SPEC-04 — the wizard's Install step over the real hooks and a stubbed fetch. */

const m = messages.exportWizard;
const AGENT = { id: "ag1", name: "Security Reviewer" } as Agent;
const REPO: Repo = {
  id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "w1",
  owner: "acme",
  name: "shop",
  full_name: "acme/shop",
  default_branch: "trunk",
  clone_path: null,
  last_polled_at: null,
  created_by: null,
};
const WORKFLOW_PATH = ".github/workflows/devdigest-review.yml";
const WORKFLOW = "name: DevDigest review\non:\n  pull_request:\n    types: [opened, synchronize]\n";
const PR_URL = "https://github.com/acme/shop/pull/42";

const BUNDLE: CiExport = {
  installation: null,
  files: [
    { path: ".devdigest/agents/security-reviewer.yaml", contents: "name: Security Reviewer\n", editable: false, size_bytes: 24 },
    { path: ".devdigest/memory.jsonl", contents: "", editable: false, size_bytes: 0 },
    { path: WORKFLOW_PATH, contents: WORKFLOW, editable: true, size_bytes: 80 },
    { path: ".devdigest/runner/index.js", contents: null, editable: false, size_bytes: 1_600_000 },
  ],
  bundle_hash: "hash-1",
  job_name: "devdigest-review",
  pr_url: null,
  zip_base64: null,
  warnings: [],
};
const INSTALLATION = { id: "ci1", agent_id: AGENT.id, repo: "acme/shop", target_type: "gha" as const, installed_at: "2026-12-15T10:00:00Z" };

type Reply = { status: number; body: unknown };

/** Previews answer with BUNDLE; installs with `install(body)` (a Reply or a promise of one). */
function stubFetch(install: (body: CiExportInputBody) => Reply | Promise<Reply>, preview: CiExport = BUNDLE) {
  const installs: CiExportInputBody[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/repos") return Response.json([REPO]);
      if (init?.method === "POST" && path === `/agents/${AGENT.id}/export-ci`) {
        const body = JSON.parse(String(init.body)) as CiExportInputBody;
        if (body.action === "preview") return Response.json(preview);
        installs.push(body);
        const reply = await install(body);
        return Response.json(reply.body, { status: reply.status });
      }
      return new Response("{}", { status: 404 });
    }),
  );
  return installs;
}

function renderWizard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ ci: messages }}>
        <ExportWizard agent={AGENT} onClose={() => {}} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const continueBtn = () => screen.getByRole("button", { name: m.continue });
const installBtn = () => screen.getByRole("button", { name: /^(Install|Installing…)$/ });
const zipRadio = () => screen.getByRole("radio", { name: new RegExp(m.methodZip) });

/** Target → Preview (optionally editing the workflow) → Configure → Install. */
async function openInstall(editedWorkflow?: string) {
  await waitFor(() => expect(continueBtn()).toBeEnabled());
  fireEvent.click(continueBtn());
  const workflowBtn = await screen.findByRole("button", { name: new RegExp(WORKFLOW_PATH) });
  if (editedWorkflow) {
    fireEvent.click(workflowBtn);
    fireEvent.change(screen.getByRole("textbox", { name: WORKFLOW_PATH }), { target: { value: editedWorkflow } });
  }
  fireEvent.click(continueBtn());
  fireEvent.click(continueBtn());
  await screen.findByRole("radiogroup", { name: m.installMethodLabel });
}

const urlApi = URL as unknown as Record<string, unknown>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete urlApi.createObjectURL;
  delete urlApi.revokeObjectURL;
});

describe("ExportWizard · Install step", () => {
  it("AC-18: while the PR is being opened Install is disabled and the log shows its phases; then the PR link appears", async () => {
    let finish: (r: Reply) => void = () => {};
    const installs = stubFetch(() => new Promise<Reply>((resolve) => (finish = resolve)));
    renderWizard();
    await openInstall();

    // Open a PR is the default method.
    expect(screen.getByRole("radio", { name: new RegExp(m.methodOpenPr) })).toBeChecked();
    fireEvent.click(installBtn());
    await waitFor(() => expect(installs).toHaveLength(1));

    // While the request runs, Install is disabled and reads "Installing…".
    expect(installBtn()).toBeDisabled();
    expect(installBtn()).toHaveTextContent(m.installing);
    // The log names each phase: the branch from the default branch, the commit, the PR.
    expect(screen.getByText(`Creating branch devdigest/ci from trunk`)).toBeInTheDocument();
    expect(screen.getByText(`Committing 4 files to devdigest/ci`)).toBeInTheDocument();
    expect(screen.getByText(`Opening a pull request into trunk`)).toBeInTheDocument();
    // The request asks for a PR.
    expect(installs[0]).toMatchObject({ action: "open_pr", repo_id: REPO.id });

    finish({ status: 200, body: { ...BUNDLE, installation: INSTALLATION, pr_url: PR_URL } });

    // When it ends, the PR link is shown and Install is enabled again.
    const link = await screen.findByRole("link", { name: m.viewPr });
    expect(link).toHaveAttribute("href", PR_URL);
    expect(screen.getByText(`Pull request ready: ${PR_URL}`)).toBeInTheDocument();
    expect(installBtn()).toBeEnabled();
  });

  it("AC-19: Download ZIP sends the reviewed workflow and bundle hash, then downloads the archive", async () => {
    const installs = stubFetch(() => ({
      status: 200,
      body: { ...BUNDLE, installation: INSTALLATION, zip_base64: "UEsDBA==" },
    }));
    const created: Blob[] = [];
    urlApi.createObjectURL = vi.fn((b: Blob) => {
      created.push(b);
      return "blob:zip-1";
    });
    urlApi.revokeObjectURL = vi.fn();
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(`${this.download} ${this.href}`);
    });
    const reviewed = `${WORKFLOW}# reviewed by me\n`;
    renderWizard();
    await openInstall(reviewed);

    fireEvent.click(zipRadio());
    fireEvent.click(installBtn());

    // The browser downloads the returned archive under the repository's name.
    await waitFor(() => expect(downloads).toEqual(["devdigest-ci-acme-shop.zip blob:zip-1"]));
    expect(created[0]!.type).toBe("application/zip");
    // The request is a ZIP export of the reviewed workflow against the previewed bundle; the client sends no
    // file paths or other file contents (the server regenerates them).
    expect(installs).toEqual([
      {
        repo_id: REPO.id,
        target: "gha",
        action: "zip",
        triggers: ["opened", "synchronize"],
        post_as: "github_review",
        workflow: reviewed,
        bundle_hash: "hash-1",
      },
    ]);
    // The step confirms the download.
    expect(screen.getByText(m.zipReady.replace("{file}", "devdigest-ci-acme-shop.zip"))).toBeInTheDocument();
  });

  it("AC-21: a failed PR shows the reason and Download ZIP stays available", async () => {
    const reason = "the token needs the `workflow` scope (classic) or Workflows: write (fine-grained)";
    const installs = stubFetch((body) =>
      body.action === "open_pr"
        ? { status: 502, body: { error: { code: "github_error", message: reason } } }
        : { status: 200, body: { ...BUNDLE, installation: INSTALLATION, zip_base64: "UEsDBA==" } },
    );
    urlApi.createObjectURL = vi.fn(() => "blob:zip-1");
    urlApi.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderWizard();
    await openInstall();

    fireEvent.click(installBtn());

    // The reason is shown, in the result and in the log.
    expect(await screen.findByRole("alert")).toHaveTextContent(m.installFailed.replace("{reason}", reason));
    expect(screen.getByText(reason)).toBeInTheDocument();
    // No PR link is offered.
    expect(screen.queryByRole("link", { name: m.viewPr })).not.toBeInTheDocument();
    // Download ZIP is still available, and Install can be used again.
    expect(zipRadio()).toBeEnabled();
    expect(installBtn()).toBeEnabled();

    // Falling back to the ZIP works.
    fireEvent.click(zipRadio());
    fireEvent.click(installBtn());
    expect(await screen.findByText(m.zipReady.replace("{file}", "devdigest-ci-acme-shop.zip"))).toBeInTheDocument();
    expect(installs.map((b) => b.action)).toEqual(["open_pr", "zip"]);
  });

  it("EC-6: when the export replaces another agent on the repository, Install repeats the warning", async () => {
    const warning =
      'acme/shop already runs "Style Reviewer" in CI. Installing replaces devdigest-review.yml, so that agent stops reviewing there; its past runs are kept.';
    stubFetch(() => ({ status: 200, body: BUNDLE }), { ...BUNDLE, warnings: [warning] });
    renderWizard();
    await openInstall();

    // The Install step shows the server's replace warning before the user installs.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(m.warningsLabel);
    expect(status).toHaveTextContent(warning);
    // Both install methods stay available; the warning informs, it does not block.
    expect(installBtn()).toBeEnabled();
  });

  it("a 409 preview_stale goes back to Preview, previews again, and the next install uses the new hash", async () => {
    const previews: CiExportInputBody[] = [];
    const installs: CiExportInputBody[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname;
        if (path === "/repos") return Response.json([REPO]);
        const body = JSON.parse(String(init?.body)) as CiExportInputBody;
        if (body.action === "preview") {
          previews.push(body);
          return Response.json({ ...BUNDLE, bundle_hash: `hash-${previews.length}` });
        }
        installs.push(body);
        if (installs.length === 1) {
          return Response.json(
            { error: { code: "preview_stale", message: "The agent changed since the preview. Preview again." } },
            { status: 409 },
          );
        }
        return Response.json({ ...BUNDLE, installation: INSTALLATION, pr_url: PR_URL });
      }),
    );
    renderWizard();
    await openInstall();
    fireEvent.click(installBtn());

    // The stale install lands back on Preview with a notice that the files were refreshed.
    expect(await screen.findByText(m.previewRefreshed)).toBeInTheDocument();
    // The preview was requested again, giving a new bundle hash.
    await waitFor(() => expect(previews).toHaveLength(2));

    fireEvent.click(continueBtn());
    fireEvent.click(continueBtn());
    await screen.findByRole("radiogroup", { name: m.installMethodLabel });
    fireEvent.click(installBtn());
    // The second install is checked against the refreshed preview's hash and opens the PR.
    await waitFor(() => expect(installs).toHaveLength(2));
    expect(installs[1]).toMatchObject({ action: "open_pr", bundle_hash: "hash-2" });
    expect(await screen.findByRole("link", { name: m.viewPr })).toHaveAttribute("href", PR_URL);
  });
});
