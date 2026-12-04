import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDocList, Repo } from "@devdigest/shared";
import skillsMessages from "../../../../../messages/en/skills.json";
import contextMessages from "../../../../../messages/en/context.json";
import type { SkillDetail } from "@/lib/hooks/skills";
import { RepoProvider } from "@/lib/repo-context";
import { SkillContextTab } from "./SkillContextTab";

/** M5 — the skill's "Project context to use" over the real hooks and a stubbed fetch. */

const REPO_ID = "22222222-2222-4222-8222-222222222222";
const REPO: Repo = {
  id: REPO_ID,
  workspace_id: "w",
  owner: "acme",
  name: "shop",
  full_name: "acme/shop",
  default_branch: "main",
  clone_path: "/clones/acme/shop",
  last_polled_at: null,
  created_by: null,
};
const doc = (path: string, tokens: number) => {
  const i = path.lastIndexOf("/");
  return {
    path,
    name: path.slice(i + 1),
    folder: path.slice(0, i),
    type: "specs" as const,
    tokens,
    size: tokens * 4,
    used_by: { agents: [], skills: [] },
  };
};
const LIST: ContextDocList = {
  cloned: true,
  roots: ["**/{specs,docs,insights}/**/*.md"],
  truncated: false,
  docs: [doc("specs/a.md", 120), doc("specs/b.md", 197)],
};
const SKILL = {
  id: "sk1",
  name: "api-boundaries",
  agents: [
    { id: "ag1", name: "Security Reviewer" },
    { id: "ag2", name: "Architecture Reviewer" },
  ],
} as SkillDetail;

vi.mock("next/navigation", () => ({ usePathname: () => "/skills/sk1" }));

type Call = { method: string; path: string; search: string; body: unknown };

function stubFetch(list: ContextDocList = LIST) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const u = new URL(url);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path: u.pathname, search: u.search, body });
      const json = (b: unknown) =>
        new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (method === "GET" && u.pathname === "/repos") return json([REPO]);
      if (method === "GET" && u.pathname === `/repos/${REPO_ID}/context`) return json(list);
      if (method === "GET" && u.pathname === "/skills/sk1/context") return json({ repo_id: REPO_ID, paths: [] });
      if (method === "PUT" && u.pathname === "/skills/sk1/context") return json(body);
      return new Response("{}", { status: 404 });
    }),
  );
  return calls;
}

function renderTab() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RepoProvider>
        <NextIntlClientProvider locale="en" messages={{ skills: skillsMessages, context: contextMessages }}>
          <SkillContextTab skill={SKILL} />
        </NextIntlClientProvider>
      </RepoProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SkillContextTab", () => {
  it("AC-11: offers 'Project context to use', states the inheritance and saves the skill's ordered paths per repository", async () => {
    const calls = stubFetch();
    renderTab();

    expect(screen.getByRole("heading", { name: "Project context to use" })).toBeInTheDocument();
    expect(screen.getByText(skillsMessages.editor.context.inherit)).toBeInTheDocument();
    expect(
      screen.getByText("Inherited by 2 agents: Security Reviewer, Architecture Reviewer."),
    ).toBeInTheDocument();

    await screen.findByText("0 of 2 attached");
    expect(calls.find((c) => c.path === "/skills/sk1/context")?.search).toBe(`?repo_id=${REPO_ID}`);

    fireEvent.click(screen.getByRole("checkbox", { name: "specs/b.md" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("checkbox", { name: "specs/a.md" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PUT").map((c) => [c.path, c.body])).toEqual([
      ["/skills/sk1/context", { repo_id: REPO_ID, paths: ["specs/b.md"] }],
      ["/skills/sk1/context", { repo_id: REPO_ID, paths: ["specs/b.md", "specs/a.md"] }],
    ]);

    // G-2: the box shows what is sent — the heading, the ordered paths and the cost
    const box = screen.getByTestId("context-serialization");
    expect(within(box).getByText(/## Project context\s+- specs\/b\.md\s+- specs\/a\.md\s+≈ 317 tokens/)).toBeInTheDocument();
  });

  it("AC-24: the skill tab shows the not-cloned state for a repository without a clone", async () => {
    stubFetch({ ...LIST, cloned: false, docs: [] });
    renderTab();
    expect(await screen.findByText("Repository not cloned")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
