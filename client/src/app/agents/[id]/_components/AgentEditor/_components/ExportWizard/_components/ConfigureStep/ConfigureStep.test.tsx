import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, CiExport, CiExportInputBody, CiTrigger, Repo } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/ci.json";
import { ExportWizard } from "../../ExportWizard";

/** SPEC-04 — the wizard's Configure step over the real hooks and a stubbed fetch. */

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
const WORKFLOW_PATH = ".github/workflows/devdigest-review.yml";

/** The fake server's workflow: its trigger and post-as lines follow the request. */
function workflowFor(input: CiExportInputBody): string {
  return `on:\n  pull_request:\n    types: [${(input.triggers ?? []).join(", ")}]\nDEVDIGEST_POST_AS: ${input.post_as}\n`;
}

function bundleFor(input: CiExportInputBody): CiExport {
  return {
    installation: null,
    files: [
      { path: ".devdigest/agents/security-reviewer.yaml", contents: "name: Security Reviewer\n", editable: false, size_bytes: 24 },
      { path: WORKFLOW_PATH, contents: workflowFor(input), editable: true, size_bytes: 80 },
    ],
    bundle_hash: "hash-1",
    job_name: "devdigest-review",
    pr_url: null,
    zip_base64: null,
    warnings: [],
  };
}

function stubFetch() {
  const posts: CiExportInputBody[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/repos") return Response.json([REPO]);
      if (init?.method === "POST" && path === `/agents/${AGENT.id}/export-ci`) {
        const body = JSON.parse(String(init.body)) as CiExportInputBody;
        posts.push(body);
        return Response.json(bundleFor(body));
      }
      return new Response("{}", { status: 404 });
    }),
  );
  return posts;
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
const trigger = (tr: CiTrigger) => screen.getByRole("checkbox", { name: tr });

/** Target → Preview (first preview POST) → Configure. */
async function openConfigure() {
  await waitFor(() => expect(continueBtn()).toBeEnabled());
  fireEvent.click(continueBtn());
  await screen.findByRole("button", { name: new RegExp(WORKFLOW_PATH) });
  fireEvent.click(continueBtn());
  await screen.findByText(m.triggerLabel);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ExportWizard · Configure step", () => {
  it("AC-14: defaults, a change re-runs the preview, and a refused overwrite keeps the hand edit", async () => {
    const posts = stubFetch();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWizard();
    await openConfigure();

    // opened and synchronize are on by default, reopened is off (G-2).
    expect(trigger("opened")).toBeChecked();
    expect(trigger("synchronize")).toBeChecked();
    expect(trigger("reopened")).not.toBeChecked();
    // GitHub review is the default publishing method; PR comment and none are offered.
    expect(screen.getByRole("radio", { name: m.postAs.githubReview })).toBeChecked();
    expect(screen.getByRole("radio", { name: m.postAs.prComment })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: m.postAs.none })).not.toBeChecked();

    // Changing the publishing method regenerates the workflow with a new preview POST.
    fireEvent.click(screen.getByRole("radio", { name: m.postAs.prComment }));
    await waitFor(() => expect(posts).toHaveLength(2));
    // The new preview carries the chosen method and the current triggers.
    expect(posts[1]).toMatchObject({ action: "preview", post_as: "pr_comment", triggers: ["opened", "synchronize"] });
    await waitFor(() => expect(continueBtn()).toBeEnabled());

    // Edit the regenerated workflow by hand on Preview, then come back to Configure.
    fireEvent.click(screen.getByRole("button", { name: m.back }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(WORKFLOW_PATH) }));
    const edited = "# my own workflow\n";
    fireEvent.change(screen.getByRole("textbox", { name: WORKFLOW_PATH }), { target: { value: edited } });
    fireEvent.click(continueBtn());

    // Turning reopened on after a hand edit asks before replacing the edit.
    fireEvent.click(trigger("reopened"));
    expect(confirm).toHaveBeenCalledWith(m.confirmOverwrite);
    // Refusing keeps the settings as they were and sends no new preview.
    expect(trigger("reopened")).not.toBeChecked();
    expect(posts).toHaveLength(2);

    // The hand edit is still the workflow on Preview.
    fireEvent.click(screen.getByRole("button", { name: m.back }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(WORKFLOW_PATH) }));
    expect(screen.getByRole("textbox", { name: WORKFLOW_PATH })).toHaveValue(edited);

    // Accepting the prompt regenerates: a new POST with reopened, and the edit is replaced.
    confirm.mockReturnValue(true);
    fireEvent.click(continueBtn());
    fireEvent.click(trigger("reopened"));
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[2]).toMatchObject({ triggers: ["opened", "synchronize", "reopened"], post_as: "pr_comment" });
    await waitFor(() => expect(continueBtn()).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: m.back }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(WORKFLOW_PATH) }));
    expect(screen.getByRole("textbox", { name: WORKFLOW_PATH })).toHaveValue(
      workflowFor({ repo_id: REPO.id, triggers: ["opened", "synchronize", "reopened"], post_as: "pr_comment" }),
    );
  });

  it("AC-15: lists the secrets the workflow expects and names the job to require", async () => {
    stubFetch();
    renderWizard();
    await openConfigure();

    // Both secrets are listed, with no status badge (G-3): the user sets the key, Actions provides the token.
    expect(screen.getByText("OPENROUTER_API_KEY")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(m.secretOpenrouter.slice(0, 20)))).toBeInTheDocument();
    expect(screen.getByText("GITHUB_TOKEN")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(m.secretGithubToken.slice(0, 20)))).toBeInTheDocument();
    // The info box says a merge is blocked by Fail CI on plus the devdigest-review job as a required check.
    expect(
      screen.getByText(m.requiredCheckBody.replace("{job}", "devdigest-review")),
    ).toBeInTheDocument();
  });

  it("AC-16: with no trigger selected, Continue is disabled and the step says why", async () => {
    const posts = stubFetch();
    renderWizard();
    await openConfigure();
    await waitFor(() => expect(continueBtn()).toBeEnabled());

    fireEvent.click(trigger("opened"));
    await waitFor(() => expect(posts).toHaveLength(2));
    await waitFor(() => expect(continueBtn()).toBeEnabled());
    fireEvent.click(trigger("synchronize"));

    // With no event left, Continue is disabled and the reason is shown.
    expect(continueBtn()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(m.triggerRequired);
    // No preview is requested for an empty trigger set (the contract needs at least one).
    expect(posts).toHaveLength(2);

    // Selecting an event again lifts the block.
    fireEvent.click(trigger("synchronize"));
    await waitFor(() => expect(continueBtn()).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
