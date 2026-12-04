import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDocList, ContextDocListItem, ContextDocText } from "@devdigest/shared";
import messages from "../../../messages/en/context.json";
import { ContextDocsPicker } from "./ContextDocsPicker";

/** M5 — the shared document picker of the agent and skill Context tabs, over a stubbed fetch. */

const item = (path: string, tokens: number, type: ContextDocListItem["type"]): ContextDocListItem => {
  const i = path.lastIndexOf("/");
  return {
    path,
    name: path.slice(i + 1),
    folder: i < 0 ? "" : path.slice(0, i),
    type,
    tokens,
    size: tokens * 4,
    used_by: { agents: [], skills: [] },
  };
};
const LIST: ContextDocList = {
  cloned: true,
  roots: ["**/{specs,docs,insights}/**/*.md"],
  truncated: false,
  docs: [
    item("specs/api-rules.md", 120, "specs"),
    item("docs/arch/overview.md", 197, "docs"),
    item("insights/2026-incident.md", 42, "insights"),
  ],
};

type Route = { method: string; path: string; status?: number; body: unknown };

function stubFetch(routes: Route[]) {
  const calls: Array<{ method: string; path: string; search: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const u = new URL(url);
      calls.push({ method, path: u.pathname, search: u.search });
      const r = routes.find((x) => x.method === method && x.path === u.pathname);
      if (!r) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

/** Holds the saved paths like the real tab does (the owner query is optimistic). */
function Harness({ initial, onSave }: { initial: string[]; onSave: (paths: string[]) => void }) {
  const [paths, setPaths] = React.useState(initial);
  return (
    <ContextDocsPicker
      repoId="r1"
      attached={paths}
      onSave={(next) => {
        onSave(next);
        setPaths(next);
      }}
    />
  );
}

function renderPicker(initial: string[] = [], onSave = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ context: messages }}>
        <Harness initial={initial} onSave={onSave} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onSave;
}

const rowPaths = () => screen.getAllByTestId("context-doc-row").map((r) => r.getAttribute("aria-label"));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ContextDocsPicker", () => {
  it("AC-5: shows rows with checkbox, file name, folder, type badge and Preview, attached first in saved order, and the count", async () => {
    stubFetch([{ method: "GET", path: "/repos/r1/context", body: LIST }]);
    renderPicker(["insights/2026-incident.md", "specs/api-rules.md"]);

    await screen.findByText("2 of 3 attached");
    expect(rowPaths()).toEqual(["insights/2026-incident.md", "specs/api-rules.md", "docs/arch/overview.md"]);

    const row = screen.getAllByTestId("context-doc-row")[2]!;
    expect(within(row).getByRole("checkbox", { name: "docs/arch/overview.md" })).toHaveAttribute("aria-checked", "false");
    expect(within(row).getByText("overview.md")).toHaveAttribute("title", "docs/arch/overview.md");
    expect(within(row).getByText("docs/arch")).toBeInTheDocument();
    expect(within(row).getByText("doc")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Preview docs/arch/overview.md" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "specs/api-rules.md" })).toHaveAttribute("aria-checked", "true");
  });

  it("AC-6: 'Filter documents' keeps only rows whose path contains the text, ignoring case", async () => {
    stubFetch([{ method: "GET", path: "/repos/r1/context", body: LIST }]);
    renderPicker();
    await screen.findByText("0 of 3 attached");

    fireEvent.change(screen.getByRole("textbox", { name: "Filter documents" }), { target: { value: "ARCH/" } });
    expect(rowPaths()).toEqual(["docs/arch/overview.md"]);

    fireEvent.change(screen.getByRole("textbox", { name: "Filter documents" }), { target: { value: "nothing" } });
    expect(screen.queryAllByTestId("context-doc-row")).toHaveLength(0);
    expect(screen.getByText("No documents match “nothing”.")).toBeInTheDocument();
  });

  it("AC-9: ticking two docs of 120 and 197 tokens shows ≈ 317 tokens with no model request", async () => {
    const calls = stubFetch([{ method: "GET", path: "/repos/r1/context", body: LIST }]);
    const onSave = renderPicker();
    await screen.findByText("≈ 0 tokens");

    fireEvent.click(screen.getByRole("checkbox", { name: "specs/api-rules.md" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "docs/arch/overview.md" }));

    expect(onSave).toHaveBeenLastCalledWith(["specs/api-rules.md", "docs/arch/overview.md"]);
    expect(screen.getByText("≈ 317 tokens")).toBeInTheDocument();
    expect(screen.getByText("2 of 3 attached")).toBeInTheDocument();
    // the total comes from the list: the only request is the document list itself
    expect(calls).toEqual([{ method: "GET", path: "/repos/r1/context", search: "" }]);
  });

  it("AC-10: Preview renders the document as Markdown with raw HTML left as inert text", async () => {
    const doc: ContextDocText = {
      ...item("specs/api-rules.md", 120, "specs"),
      text: "# API rules\n\nThe `api/` module must not import `db/`.\n\n<img src=x onerror=alert(1)>\n",
    };
    const calls = stubFetch([
      { method: "GET", path: "/repos/r1/context", body: LIST },
      { method: "GET", path: "/repos/r1/context/doc", body: doc },
    ]);
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Preview specs/api-rules.md" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("heading", { name: "API rules" })).toBeInTheDocument();
    expect(within(dialog).getByText(/onerror=alert\(1\)/)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(calls.find((c) => c.path === "/repos/r1/context/doc")?.search).toBe("?path=specs%2Fapi-rules.md");
  });

  it("AC-24: a repository without a clone shows the not-cloned state with its reason instead of a list", async () => {
    stubFetch([{ method: "GET", path: "/repos/r1/context", body: { ...LIST, cloned: false, docs: [] } }]);
    renderPicker(["specs/api-rules.md"]);

    expect(await screen.findByText("Repository not cloned")).toBeInTheDocument();
    expect(screen.getByText(/read from the repository’s local clone/)).toBeInTheDocument();
    expect(screen.queryAllByTestId("context-doc-row")).toHaveLength(0);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("AC-25: an attached path that is not in the list is a ticked row marked missing that can be unticked", async () => {
    stubFetch([{ method: "GET", path: "/repos/r1/context", body: LIST }]);
    const onSave = renderPicker(["specs/deleted.md", "specs/api-rules.md"]);

    await screen.findByText("2 of 4 attached");
    const row = screen.getAllByTestId("context-doc-row")[0]!;
    expect(row).toHaveAttribute("aria-label", "specs/deleted.md");
    expect(within(row).getByRole("checkbox", { name: "specs/deleted.md" })).toHaveAttribute("aria-checked", "true");
    expect(within(row).getByText("missing")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("checkbox", { name: "specs/deleted.md" }));
    expect(onSave).toHaveBeenLastCalledWith(["specs/api-rules.md"]);
  });

  it("NFR-4: each checkbox is labelled by its path and attached rows move up and down from the keyboard", async () => {
    stubFetch([{ method: "GET", path: "/repos/r1/context", body: LIST }]);
    const onSave = renderPicker(["specs/api-rules.md", "docs/arch/overview.md"]);
    await screen.findByText("2 of 3 attached");

    for (const d of LIST.docs) expect(screen.getByRole("checkbox", { name: d.path })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move specs/api-rules.md up" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Move insights/2026-incident.md up" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Move specs/api-rules.md down" }));
    expect(onSave).toHaveBeenLastCalledWith(["docs/arch/overview.md", "specs/api-rules.md"]);
    expect(rowPaths().slice(0, 2)).toEqual(["docs/arch/overview.md", "specs/api-rules.md"]);

    // drag works too, for pointer users
    const rows = screen.getAllByTestId("context-doc-row");
    fireEvent.dragStart(rows[1]!);
    fireEvent.dragOver(rows[0]!);
    fireEvent.drop(rows[0]!);
    expect(onSave).toHaveBeenLastCalledWith(["specs/api-rules.md", "docs/arch/overview.md"]);
  });

  it("EC-1: no matching documents shows the search roots and 0 of 0", async () => {
    stubFetch([{ method: "GET", path: "/repos/r1/context", body: { ...LIST, docs: [] } }]);
    renderPicker();
    expect(await screen.findByText("0 of 0 attached")).toBeInTheDocument();
    expect(screen.getByText(/\*\*\/\{specs,docs,insights\}\/\*\*\/\*\.md/)).toBeInTheDocument();
  });

  it("shows an error with retry when the list fails, and refetches on retry", async () => {
    const calls = stubFetch([{ method: "GET", path: "/repos/r1/context", status: 500, body: { error: { message: "boom" } } }]);
    renderPicker();
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(calls.filter((c) => c.path === "/repos/r1/context")).toHaveLength(2));
  });
});
