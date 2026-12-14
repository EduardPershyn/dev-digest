import type { EvalExpectation, EvalExpectationPatch } from "@devdigest/shared";

/** "11" for one line, "11–13" for a range. */
export function lineRange(start: number, end: number): string {
  return start === end ? `${start}` : `${start}–${end}`;
}

/** Where an expectation came from: a seed fixture, a finding, or a finding since deleted (EC-7). */
export function expectationSource(e: Pick<EvalExpectation, "source" | "source_finding_id">): "seed" | "finding" | "deleted" {
  if (e.source === "seed") return "seed";
  return e.source_finding_id ? "finding" : "deleted";
}

/** Editable fields of an expectation row (line numbers as typed text). */
export interface ExpectationDraft {
  kind: EvalExpectation["kind"];
  file: string;
  startLine: string;
  endLine: string;
  title: string;
}

export function toDraft(e: EvalExpectation): ExpectationDraft {
  return { kind: e.kind, file: e.file, startLine: String(e.start_line), endLine: String(e.end_line), title: e.title };
}

/** The PATCH body, or `null` while a field is empty or the lines are not 1 ≤ start ≤ end. */
export function toPatch(d: ExpectationDraft): EvalExpectationPatch | null {
  const start = Number(d.startLine);
  const end = Number(d.endLine);
  const file = d.file.trim();
  const title = d.title.trim();
  if (!file || !title || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > end) return null;
  return { kind: d.kind, file, start_line: start, end_line: end, title };
}
