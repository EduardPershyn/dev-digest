import {
  EvalCaseFromFindingInput,
  type EvalCaseTarget,
  type EvalExpectationKind,
  type FindingRecord,
} from "@devdigest/shared";
import { ApiError } from "@/lib/api";

/** Max expectation title length (the contract's `title` cap). */
export const TITLE_MAX = 300;

/** The editable fields of the dialog (line numbers kept as typed text). */
export interface ExpectationFields {
  kind: EvalExpectationKind;
  file: string;
  startLine: string;
  endLine: string;
  title: string;
}

/** Prefill from the finding: accepted → must_find, dismissed → must_not_flag (AC-2, R2). */
export function initialFields(f: FindingRecord): ExpectationFields {
  return {
    kind: f.accepted_at ? "must_find" : "must_not_flag",
    file: f.file,
    startLine: String(f.start_line),
    endLine: String(f.end_line),
    title: f.title.slice(0, TITLE_MAX),
  };
}

/** The request body, or `null` while a field is invalid. `caseName` is sent only for a new case. */
export function buildInput(
  fields: ExpectationFields,
  severity: FindingRecord["severity"],
  caseName: string | null,
): EvalCaseFromFindingInput | null {
  const parsed = EvalCaseFromFindingInput.safeParse({
    kind: fields.kind,
    file: fields.file.trim(),
    start_line: Number(fields.startLine),
    end_line: Number(fields.endLine),
    title: fields.title.trim(),
    severity,
    ...(caseName != null ? { case_name: caseName } : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** Start line after end line: shown next to the line fields before any request (AC-8). */
export function lineOrderError(fields: Pick<ExpectationFields, "startLine" | "endLine">): boolean {
  const start = Number(fields.startLine);
  const end = Number(fields.endLine);
  return Number.isInteger(start) && Number.isInteger(end) && start > end;
}

/** Case the finding already belongs to: from the preview, or from a 409 on Save (AC-7). */
export function alreadyInName(target: EvalCaseTarget | undefined, saveError: unknown): string | null {
  if (target?.already_in) return target.already_in.case_name;
  if (saveError instanceof ApiError && saveError.status === 409) {
    const name = (saveError.details as { case_name?: unknown } | undefined)?.case_name;
    if (typeof name === "string") return name;
  }
  return null;
}

/** Where a failed Save's message is shown: next to the lines (422), else inline (409 name, 413, …). */
export function saveErrorPlacement(saveError: unknown): { lines: string | null; other: string | null } {
  if (!saveError) return { lines: null, other: null };
  if (!(saveError instanceof ApiError)) {
    return { lines: null, other: saveError instanceof Error ? saveError.message : String(saveError) };
  }
  if (saveError.status === 422) return { lines: saveError.message, other: null };
  return { lines: null, other: saveError.message };
}
