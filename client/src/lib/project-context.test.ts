import { describe, it, expect } from "vitest";
import type { ContextDoc } from "@devdigest/shared";
import {
  attachedPaths,
  buildContextRows,
  filterContextRows,
  moveAttached,
  splitPath,
  sumTokens,
  toggleAttached,
} from "./project-context";

/** M5 — pure rules behind the agent and skill Context tabs (specs/M5-project-context.md). */

const doc = (path: string, tokens: number, type: ContextDoc["type"] = "docs"): ContextDoc => ({
  path,
  ...splitPath(path),
  type,
  tokens,
  size: tokens * 4,
});
const DOCS = [doc("specs/b.md", 120, "specs"), doc("docs/a.md", 197), doc("insights/c.md", 5, "insights")];

describe("project-context rows", () => {
  it("splitPath gives the basename and the folder ('' at the root)", () => {
    expect(splitPath("docs/arch/api.md")).toEqual({ name: "api.md", folder: "docs/arch" });
    expect(splitPath("README.md")).toEqual({ name: "README.md", folder: "" });
  });

  it("AC-5: attached rows come first in saved order, the rest alphabetically", () => {
    const rows = buildContextRows(["specs/b.md", "insights/c.md"], DOCS);
    expect(rows.map((r) => [r.path, r.attached])).toEqual([
      ["specs/b.md", true],
      ["insights/c.md", true],
      ["docs/a.md", false],
    ]);
    expect(rows[0]).toMatchObject({ name: "b.md", folder: "specs", type: "specs", tokens: 120, missing: false });
  });

  it("AC-25: an attached path that is not in the list is a ticked missing row with no type and 0 tokens", () => {
    const rows = buildContextRows(["gone/old.md", "docs/a.md"], DOCS);
    expect(rows[0]).toEqual({
      path: "gone/old.md",
      name: "old.md",
      folder: "gone",
      type: null,
      tokens: 0,
      attached: true,
      missing: true,
    });
    expect(attachedPaths(rows)).toEqual(["gone/old.md", "docs/a.md"]);
  });

  it("AC-6: filtering matches the full path, ignoring case, and keeps the order", () => {
    const rows = buildContextRows([], DOCS);
    expect(filterContextRows(rows, "  SPECS/ ").map((r) => r.path)).toEqual(["specs/b.md"]);
    expect(filterContextRows(rows, ".MD").map((r) => r.path)).toEqual(["docs/a.md", "insights/c.md", "specs/b.md"]);
    expect(filterContextRows(rows, "")).toBe(rows);
  });

  it("AC-9: the token total sums the attached rows only", () => {
    expect(sumTokens(buildContextRows(["specs/b.md", "docs/a.md"], DOCS))).toBe(317);
    expect(sumTokens(buildContextRows([], DOCS))).toBe(0);
  });

  it("AC-7: ticking appends, unticking removes, moving reorders the saved paths", () => {
    expect(toggleAttached(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleAttached(["a", "b"], "b", true)).toEqual(["a", "b"]);
    expect(toggleAttached(["a", "b"], "a", false)).toEqual(["b"]);
    expect(moveAttached(["a", "b", "c"], 2, 1)).toEqual(["a", "c", "b"]);
  });
});
