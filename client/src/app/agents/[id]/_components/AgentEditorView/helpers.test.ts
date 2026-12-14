import { describe, it, expect } from "vitest";
import { resolveEditorTab } from "./helpers";

describe("resolveEditorTab", () => {
  it("AC-5: ?tab=context opens the Context tab", () => {
    expect(resolveEditorTab("context")).toBe("context");
  });

  it("keeps config and skills; unknown or missing → config", () => {
    expect(resolveEditorTab("skills")).toBe("skills");
    expect(resolveEditorTab("config")).toBe("config");
    expect(resolveEditorTab("stats")).toBe("config");
    expect(resolveEditorTab(null)).toBe("config");
  });

  it("SPEC-03: ?tab=evals opens the Evals tab", () => {
    // The Evals tab (R10) is a known tab, so the link from the dialog and the dashboard opens it.
    expect(resolveEditorTab("evals")).toBe("evals");
  });
});
