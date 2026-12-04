import { describe, it, expect } from "vitest";
import { resolveEditorTab } from "./helpers";

describe("resolveEditorTab", () => {
  it("AC-5: ?tab=context opens the Context tab", () => {
    expect(resolveEditorTab("context")).toBe("context");
  });

  it("keeps config and skills; unknown or missing → config", () => {
    expect(resolveEditorTab("skills")).toBe("skills");
    expect(resolveEditorTab("config")).toBe("config");
    expect(resolveEditorTab("evals")).toBe("config");
    expect(resolveEditorTab(null)).toBe("config");
  });
});
