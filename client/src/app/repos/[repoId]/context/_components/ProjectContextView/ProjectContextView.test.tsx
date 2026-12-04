import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDocList, ContextDocListItem, ContextDocText } from "@devdigest/shared";
import messages from "../../../../../../../messages/en/context.json";
import { ProjectContextView } from "./ProjectContextView";

/** M5 — the read-only Project Context page over the real hooks and a stubbed fetch. */

vi.mock("next/navigation", () => ({ useParams: () => ({ repoId: "r1" }) }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/repo-not-found", () => ({ RepoNotFound: () => <div>not found</div> }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { id: "r1", full_name: "acme/shop" } }),
  useRepoNotFound: () => false,
}));

const item = (
  path: string,
  tokens: number,
  type: ContextDocListItem["type"],
  used_by: ContextDocListItem["used_by"] = { agents: [], skills: [] },
): ContextDocListItem => {
  const i = path.lastIndexOf("/");
  return { path, name: path.slice(i + 1), folder: path.slice(0, i), type, tokens, size: tokens * 4, used_by };
};
const LIST: ContextDocList = {
  cloned: true,
  roots: ["**/{specs,docs,insights}/**/*.md"],
  truncated: false,
  docs: [
    item("specs/api-rules.md", 120, "specs", {
      agents: [{ id: "ag1", name: "Security Reviewer" }],
      skills: [{ id: "sk1", name: "api-boundaries" }],
    }),
    item("docs/arch/overview.md", 197, "docs"),
  ],
};
const TEXT: Record<string, ContextDocText> = {
  "specs/api-rules.md": { ...item("specs/api-rules.md", 120, "specs"), text: "# API rules\n\nNever import `db/`." },
  "docs/arch/overview.md": { ...item("docs/arch/overview.md", 197, "docs"), text: "# Overview\n\nLayers." },
};

function stubFetch(list: ContextDocList = LIST) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url);
      const json = (b: unknown) =>
        new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (u.pathname === "/repos/r1/context") return json(list);
      if (u.pathname === "/repos/r1/context/doc") return json(TEXT[u.searchParams.get("path") ?? ""]);
      return new Response("{}", { status: 404 });
    }),
  );
}

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ context: messages }}>
        <ProjectContextView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProjectContextView", () => {
  it("AC-4: lists the documents and shows the selected one's text, tokens and used-by names, with no attach or edit control", async () => {
    stubFetch();
    renderView();

    const rows = await screen.findAllByTestId("context-page-row");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["docs/arch/overview.md", "specs/api-rules.md"]);
    expect(screen.getByText("2 documents · ≈ 317 tokens in all")).toBeInTheDocument();

    fireEvent.click(within(rows[1]!).getByRole("button"));
    const pane = screen.getByTestId("context-page-preview");
    expect(await within(pane).findByRole("heading", { name: "API rules" })).toBeInTheDocument();
    expect(within(pane).getByText("≈ 120 tokens")).toBeInTheDocument();
    expect(within(pane).getByRole("link", { name: "Security Reviewer" })).toHaveAttribute("href", "/agents/ag1?tab=context");
    expect(within(pane).getByRole("link", { name: "api-boundaries" })).toHaveAttribute("href", "/skills/sk1?tab=context");

    // read-only (R21, G-1): nothing that attaches, edits, uploads or deletes
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /edit|save|delete|upload|attach|new/i })).not.toBeInTheDocument();
  });

  it("AC-24: a repository without a clone shows the not-cloned state with its reason", async () => {
    stubFetch({ ...LIST, cloned: false, docs: [] });
    renderView();
    expect(await screen.findByText("Repository not cloned")).toBeInTheDocument();
    expect(screen.getByText(/read from the repository’s local clone/)).toBeInTheDocument();
    expect(screen.queryAllByTestId("context-page-row")).toHaveLength(0);
  });
});
