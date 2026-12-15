/* ci.ts — pure rules of Export to CI + CI Runs (SPEC-04), shared by the Export
   Wizard, the agent CI tab and the CI Runs page. */
import type { CiFile, CiRunStatus } from "@devdigest/shared";
import { formatCost as formatUsd } from "@/components/run-cost-badge";
import { ApiError } from "./api";

/** Shown for an unknown value (cost, duration, findings). */
export const NO_VALUE = "—";

/** Message key (under the `ci` namespace) of a run status, so status is text, not colour (AC-26). */
export function statusLabelKey(status: CiRunStatus): string {
  switch (status) {
    case "succeeded":
      return "runs.status.succeeded";
    case "no_findings":
      return "runs.status.noFindings";
    case "failed":
      return "runs.status.failed";
    case "running":
      return "runs.status.running";
  }
}

/**
 * A GitHub run URL is linked only when it is an `https://github.com/…` URL; anything
 * else (`javascript:`, another host) gets no link (Untrusted Inputs).
 */
export function safeGithubUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "github.com" && url.startsWith("https://github.com/") ? u.href : null;
  } catch {
    return null;
  }
}

/** Run duration: "—" when unknown, "850 ms", "42s", "3m 05s". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return NO_VALUE;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}m ${String(sec).padStart(2, "0")}s`;
}

/** Run cost in USD; `null` → "—" (EC-12). Same format as the run cost badge. */
export function formatCost(usd: number | null | undefined): string {
  return formatUsd(usd);
}

/** Number of files in the bundle, as a label: "1 file", "6 files". */
export function filesCountLabel(files: ReadonlyArray<CiFile>): string {
  return files.length === 1 ? "1 file" : `${files.length} files`;
}

/** Size of a file shown by size only (the built runner): whole KB, at least 1. */
export function sizeInKb(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 1024));
}

/** The workflow file is the only editable file of the bundle (AC-5). */
export function workflowFile(files: ReadonlyArray<CiFile> | undefined): CiFile | undefined {
  return files?.find((f) => f.editable);
}

/**
 * A 422 that names the workflow rule it broke (AC-13): `{ rule, message }`, else null.
 * The server puts the rule in the error envelope's `details.rule`.
 */
export function workflowRejection(err: unknown): { rule: string; message: string } | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null;
  const rule = (err.details as { rule?: unknown } | undefined)?.rule;
  return typeof rule === "string" ? { rule, message: err.message } : null;
}

/** An install refused because the agent changed since the preview (409 `preview_stale`). */
export function isPreviewStale(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.code === "preview_stale";
}

/**
 * Save a base64-encoded ZIP as a file download (AC-19): `atob` → `Blob` → object URL →
 * a temporary anchor click. The object URL is released once the click has been handled.
 */
export function downloadBase64Zip(base64: string, filename: string): void {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL?.(url), 0);
}

/** File name of a downloaded bundle: `devdigest-ci-<owner>-<repo>.zip`. */
export function zipFileName(repoFullName: string): string {
  return `devdigest-ci-${repoFullName.replace(/[^A-Za-z0-9._-]+/g, "-")}.zip`;
}
