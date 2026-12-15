import { describe, it, expect, afterEach, vi } from "vitest";
import type { CiFile } from "@devdigest/shared";
import { ApiError } from "./api";
import {
  downloadBase64Zip,
  filesCountLabel,
  formatCost,
  formatDuration,
  safeGithubUrl,
  sizeInKb,
  statusLabelKey,
  workflowFile,
  workflowRejection,
  zipFileName,
} from "./ci";

/** SPEC-04 — pure rules shared by the Export Wizard, the CI tab and the CI Runs page. */

const file = (path: string, editable = false): CiFile => ({ path, contents: "x", editable, size_bytes: 1 });

describe("statusLabelKey (AC-26: status as text)", () => {
  it.each([
    ["succeeded", "runs.status.succeeded"],
    ["no_findings", "runs.status.noFindings"],
    ["failed", "runs.status.failed"],
    ["running", "runs.status.running"],
  ] as const)("%s → %s", (status, key) => {
    // Every status has its own text label in the `ci` messages.
    expect(statusLabelKey(status)).toBe(key);
  });
});

describe("safeGithubUrl (untrusted run URLs)", () => {
  it.each([
    ["https://github.com/acme/shop/actions/runs/1", "https://github.com/acme/shop/actions/runs/1"],
    ["javascript:alert(1)", null],
    ["http://github.com/acme/shop/actions/runs/1", null],
    ["https://github.com.evil.io/acme/shop", null],
    ["https://evil.io/https://github.com/x", null],
    ["not a url", null],
    [null, null],
    ["", null],
  ])("%s → %s", (url, expected) => {
    // Only an https://github.com/… URL becomes a link; anything else is shown without one.
    expect(safeGithubUrl(url)).toBe(expected);
  });
});

describe("formatDuration", () => {
  it.each([
    [null, "—"],
    [850, "850 ms"],
    [42_000, "42s"],
    [185_000, "3m 05s"],
    [3_600_000, "60m 00s"],
  ])("%s ms → %s", (ms, expected) => {
    // Unknown durations show a dash; others read as ms, seconds, or minutes and seconds.
    expect(formatDuration(ms)).toBe(expected);
  });
});

describe("formatCost (EC-12)", () => {
  it.each([
    [null, "—"],
    [0, "$0.00"],
    [0.0123, "$0.012"],
    [1.5, "$1.50"],
  ])("%s → %s", (usd, expected) => {
    // An unknown price shows a dash; a known zero is $0.00.
    expect(formatCost(usd)).toBe(expected);
  });
});

describe("bundle file helpers", () => {
  it("counts files and picks the one editable workflow file", () => {
    const files = [file(".devdigest/agents/a.yaml"), file(".github/workflows/devdigest-review.yml", true)];
    // The label pluralises the bundle's file count.
    expect(filesCountLabel(files)).toBe("2 files");
    expect(filesCountLabel([files[0]!])).toBe("1 file");
    // The workflow is the only editable file (AC-5).
    expect(workflowFile(files)?.path).toBe(".github/workflows/devdigest-review.yml");
    // The built runner is shown by size in whole KB, rounded up and at least 1 KB.
    expect(sizeInKb(1_600_000)).toBe(1563);
    expect(sizeInKb(10)).toBe(1);
  });
});

describe("workflowRejection (AC-13)", () => {
  it("reads the broken rule from a 422 envelope and ignores other errors", () => {
    const rejected = new ApiError("uses: must be pinned to a commit SHA", 422, "validation_error", {
      rule: "unpinned_action",
    });
    // A 422 that names a rule is a rejected workflow.
    expect(workflowRejection(rejected)).toEqual({
      rule: "unpinned_action",
      message: "uses: must be pinned to a commit SHA",
    });
    // A 422 without a rule (e.g. coming_soon) and other statuses are not.
    expect(workflowRejection(new ApiError("Coming soon", 422, "coming_soon"))).toBeNull();
    expect(workflowRejection(new ApiError("GitHub failed", 502, "github_error", { rule: "x" }))).toBeNull();
    expect(workflowRejection(new Error("boom"))).toBeNull();
  });
});

describe("downloadBase64Zip (AC-19)", () => {
  const urlApi = URL as unknown as Record<string, unknown>;

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete urlApi.createObjectURL;
    delete urlApi.revokeObjectURL;
  });

  function readBytes(blob: Blob): Promise<number[]> {
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve([...new Uint8Array(r.result as ArrayBuffer)]);
      r.readAsArrayBuffer(blob);
    });
  }

  it("saves the decoded bytes as a ZIP named after the repository, then releases the URL", async () => {
    vi.useFakeTimers();
    const blobs: Blob[] = [];
    urlApi.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return "blob:zip-1";
    });
    const revoke = vi.fn();
    urlApi.revokeObjectURL = revoke;
    const clicked: { href: string; download: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download, attached: document.body.contains(this) });
    });

    // "UEsDBA==" is base64 for the ZIP magic bytes "PK\x03\x04".
    downloadBase64Zip("UEsDBA==", zipFileName("acme/shop"));

    // One anchor in the page is clicked, pointing at the object URL, with the ZIP's file name.
    expect(clicked).toEqual([{ href: "blob:zip-1", download: "devdigest-ci-acme-shop.zip", attached: true }]);
    // The anchor is removed again.
    expect(document.querySelector("a[download]")).toBeNull();
    // The object URL is released after the click has been handled.
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:zip-1");

    // FileReader needs real timers in jsdom.
    vi.useRealTimers();
    // The blob holds exactly the decoded bytes, typed as a ZIP.
    expect(blobs[0]!.type).toBe("application/zip");
    expect(await readBytes(blobs[0]!)).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });
});
