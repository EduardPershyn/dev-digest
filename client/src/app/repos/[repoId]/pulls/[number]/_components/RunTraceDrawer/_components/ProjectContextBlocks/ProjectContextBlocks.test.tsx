import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ProjectContextEntry, RunTrace } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/runs.json";
import { TraceBody } from "../TraceBody";
import { ProjectContextBlocks } from "./ProjectContextBlocks";

/** M5 — "Project Context Attached Specs" in the run trace's Prompt assembly. */

const block = (path: string, body: string) => `<untrusted source="${path}">\n${body}\n</untrusted>`;
const ENTRIES: ProjectContextEntry[] = [
  {
    path: "specs/api-rules.md",
    type: "specs",
    source: "agent",
    tokens: 1200,
    status: "included",
    text: block("specs/api-rules.md", "The api/ module must not import db/ directly."),
  },
  {
    path: "docs/evil.md",
    type: "docs",
    source: "api-boundaries",
    tokens: 340,
    status: "included",
    text: block("docs/evil.md", "<img src=x onerror=alert(1)>"),
  },
  { path: "specs/deleted.md", type: "specs", source: "agent", tokens: 0, status: "missing", text: null },
];

const BASE: RunTrace = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, findings: 0, grounding: "0/0 passed" },
  prompt_assembly: { system: "You are a reviewer.", skills: null, memory: null, specs: null, user: "Review PR #482" },
  tool_calls: [],
  raw_output: "",
  memory_pulled: [],
  specs_read: [],
  log: [],
};

function withIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const openPromptAssembly = () => fireEvent.click(screen.getByText("Prompt assembly"));

afterEach(cleanup);

describe("ProjectContextBlocks", () => {
  it("AC-22: shows the group with the count and tokens of included docs, one block per doc that expands to its text, and missing entries without text", () => {
    withIntl(<ProjectContextBlocks entries={ENTRIES} />);

    const group = screen.getByTestId("project-context-blocks");
    expect(within(group).getByText("Project Context Attached Specs · 2 docs · ≈1,540 tokens")).toBeInTheDocument();
    expect(within(group).getByText("specs/api-rules.md")).toBeInTheDocument();
    expect(within(group).getByText("1,200 tok · agent")).toBeInTheDocument();
    expect(within(group).getByText("340 tok · skill api-boundaries")).toBeInTheDocument();

    // collapsed until expanded; then the exact block from the trace, as plain text
    expect(screen.queryByText(/must not import db\/ directly/)).not.toBeInTheDocument();
    fireEvent.click(within(group).getByText("specs/api-rules.md"));
    expect(screen.getByText(/must not import db\/ directly/).textContent).toBe(ENTRIES[0]!.text);

    fireEvent.click(within(group).getByText("docs/evil.md"));
    expect(screen.getByText(/onerror=alert\(1\)/)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();

    // a missing entry: its status, no text and nothing to expand
    const missing = within(group).getByTestId("project-context-missing");
    expect(missing).toHaveTextContent("specs/deleted.md");
    expect(missing).toHaveTextContent("missing · not in the clone, not sent · agent");
    expect(within(missing).queryByText("expand")).not.toBeInTheDocument();
  });

  it("AC-22: the trace drawer shows the group in Prompt assembly instead of the joined specs block", () => {
    const trace: RunTrace = {
      ...BASE,
      prompt_assembly: { ...BASE.prompt_assembly, specs: "## Project context\n…" },
      specs_read: ["specs/api-rules.md", "docs/evil.md"],
      project_context: ENTRIES,
    };
    withIntl(<TraceBody trace={trace} findings={[]} />);
    openPromptAssembly();
    expect(screen.getByText("Project Context Attached Specs · 2 docs · ≈1,540 tokens")).toBeInTheDocument();
    expect(screen.queryByText("Project context (dynamic)")).not.toBeInTheDocument();
  });

  it("AC-23: an older trace without project-context entries shows the joined specs block, or nothing", () => {
    const older: RunTrace = { ...BASE, prompt_assembly: { ...BASE.prompt_assembly, specs: "joined specs" } };
    withIntl(<TraceBody trace={older} findings={[]} />);
    openPromptAssembly();
    expect(screen.getByText("Project context (dynamic)")).toBeInTheDocument();
    expect(screen.queryByTestId("project-context-blocks")).not.toBeInTheDocument();
    cleanup();

    withIntl(<TraceBody trace={{ ...BASE, project_context: [] }} findings={[]} />);
    openPromptAssembly();
    expect(screen.queryByText("Project context (dynamic)")).not.toBeInTheDocument();
    expect(screen.queryByTestId("project-context-blocks")).not.toBeInTheDocument();
  });
});
