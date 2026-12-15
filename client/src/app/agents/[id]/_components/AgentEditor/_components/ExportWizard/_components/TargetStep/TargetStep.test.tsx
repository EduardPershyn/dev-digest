import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, CiExport, CiExportInputBody, Repo } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/ci.json";
import { RepoProvider } from "@/lib/repo-context";
import { ExportWizard } from "../../ExportWizard";

/** SPEC-04 — the wizard's Target step over the real hooks and a stubbed fetch. */

vi.mock("next/navigation", () => ({ usePathname: () => "/agents/ag1" }));

const m = messages.exportWizard;
const AGENT = { id: "ag1", name: "Security Reviewer" } as Agent;

function repo(id: string, fullName: string): Repo {
  const [owner, name] = fullName.split("/") as [string, string];
  return {
    id,
    workspace_id: "w1",
    owner,
    name,
    full_name: fullName,
    default_branch: "main",
    clone_path: null,
    last_polled_at: null,
    created_by: null,
  };
}
const SHOP = repo("11111111-1111-4111-8111-111111111111", "acme/shop");
const API = repo("22222222-2222-4222-8222-222222222222", "acme/payments-api");

const BUNDLE: CiExport = {
  installation: null,
  files: [{ path: ".github/workflows/devdigest-review.yml", contents: "on: pull_request\n", editable: true, size_bytes: 17 }],
  bundle_hash: "hash-1",
  job_name: "devdigest-review",
  pr_url: null,
  zip_base64: null,
  warnings: [],
};

function stubFetch(repos: Repo[]) {
  const posts: CiExportInputBody[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/repos") return Response.json(repos);
      if (init?.method === "POST" && path === `/agents/${AGENT.id}/export-ci`) {
        posts.push(JSON.parse(String(init.body)) as CiExportInputBody);
        return Response.json(BUNDLE);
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
      <RepoProvider>
        <NextIntlClientProvider locale="en" messages={{ ci: messages }}>
          <ExportWizard agent={AGENT} onClose={() => {}} />
        </NextIntlClientProvider>
      </RepoProvider>
    </QueryClientProvider>,
  );
}

const continueBtn = () => screen.getByRole("button", { name: m.continue });

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("ExportWizard · Target step", () => {
  it("AC-2: GitHub Actions is selected; the other targets say Coming soon and can't be chosen by click or keyboard", async () => {
    stubFetch([SHOP]);
    renderWizard();

    const gha = screen.getByRole("radio", { name: new RegExp(m.targets.gha) });
    // GitHub Actions is the selectable, selected target.
    expect(gha).toBeChecked();
    expect(gha).toBeEnabled();

    for (const key of ["circle", "jenkins", "cli"] as const) {
      const radio = screen.getByRole("radio", { name: new RegExp(m.targets[key]) });
      // Each other target is disabled, announced as such, and labelled "Coming soon" in text.
      expect(radio).toBeDisabled();
      expect(radio).toHaveAttribute("aria-disabled", "true");
      expect(radio.closest("label")).toHaveTextContent(m.comingSoon);

      // A click does not select it.
      fireEvent.click(radio);
      expect(radio).not.toBeChecked();
      // It cannot take keyboard focus, so arrow keys and Space can't reach it.
      radio.focus();
      expect(radio).not.toHaveFocus();
    }
    // GitHub Actions stays the chosen target.
    expect(gha).toBeChecked();
  });

  it("AC-3: the repository select offers the workspace's repositories and preselects the active one", async () => {
    // The active repository is acme/payments-api (the one stored by the repo switcher).
    localStorage.setItem("dd-repo", API.id);
    const posts = stubFetch([SHOP, API]);
    renderWizard();

    const select = await screen.findByRole("combobox", { name: m.repoLabel });
    // Every imported repository is offered by its full name.
    expect(screen.getByRole("option", { name: "acme/shop" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "acme/payments-api" })).toBeInTheDocument();
    // The active repository is preselected.
    await waitFor(() => expect(select).toHaveValue(API.id));

    // Picking another repository sends that one to the preview.
    fireEvent.change(select, { target: { value: SHOP.id } });
    fireEvent.click(continueBtn());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ action: "preview", repo_id: SHOP.id, target: "gha" });
  });

  it("EC-3: with no imported repository, Target says to import one first and Continue is disabled", async () => {
    const posts = stubFetch([]);
    renderWizard();

    // The step explains that a repository must be imported first.
    expect(await screen.findByRole("alert")).toHaveTextContent(m.noRepos);
    // No repository can be picked and Continue stays disabled.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(continueBtn()).toBeDisabled();
    // Nothing is previewed.
    expect(posts).toHaveLength(0);
  });
});
