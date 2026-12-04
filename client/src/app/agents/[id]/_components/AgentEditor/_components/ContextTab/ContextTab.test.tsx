import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, ContextDocList, Repo } from "@devdigest/shared";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import contextMessages from "../../../../../../../../messages/en/context.json";
import { RepoProvider } from "@/lib/repo-context";
import { ContextTab } from "./ContextTab";

/** M5 — the agent Context tab over the real hooks and a stubbed fetch: what the PUT carries. */

const REPO_ID = "11111111-1111-4111-8111-111111111111";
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
    type: "docs" as const,
    tokens,
    size: tokens * 4,
    used_by: { agents: [], skills: [] },
  };
};
const LIST: ContextDocList = {
  cloned: true,
  roots: ["**/{specs,docs,insights}/**/*.md"],
  truncated: false,
  docs: [doc("docs/a.md", 10), doc("docs/b.md", 20), doc("docs/c.md", 30)],
};
const AGENT = { id: "ag1", name: "Security Reviewer" } as Agent;

vi.mock("next/navigation", () => ({ usePathname: () => "/agents/ag1" }));

type Call = { method: string; path: string; search: string; body: unknown };

function stubFetch() {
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
      if (method === "GET" && u.pathname === `/repos/${REPO_ID}/context`) return json(LIST);
      if (method === "GET" && u.pathname === "/agents/ag1/context") return json({ repo_id: REPO_ID, paths: ["docs/b.md"] });
      if (method === "PUT" && u.pathname === "/agents/ag1/context") return json(body);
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
        <NextIntlClientProvider locale="en" messages={{ agents: agentsMessages, context: contextMessages }}>
          <ContextTab agent={AGENT} />
        </NextIntlClientProvider>
      </RepoProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("agent ContextTab", () => {
  it("AC-7: ticking and reordering PUT the agent's ordered paths for the active repository", async () => {
    const calls = stubFetch();
    renderTab();

    await screen.findByText("1 of 3 attached");
    expect(screen.getByText("Repository: acme/shop")).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/agents/ag1/context")?.search).toBe(`?repo_id=${REPO_ID}`);

    fireEvent.click(screen.getByRole("checkbox", { name: "docs/c.md" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(calls.filter((c) => c.method === "PUT")[0]).toMatchObject({
      path: "/agents/ag1/context",
      body: { repo_id: REPO_ID, paths: ["docs/b.md", "docs/c.md"] },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Move docs/c.md up" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PUT")[1]!.body).toEqual({
      repo_id: REPO_ID,
      paths: ["docs/c.md", "docs/b.md"],
    });
    expect(screen.getByText("≈ 50 tokens")).toBeInTheDocument();
    expect(screen.getByText(agentsMessages.context.footer)).toBeInTheDocument();
  });
});
