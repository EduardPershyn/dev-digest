import {
  PrBrief,
  type BlastRadius,
  type BlastRadiusResponse,
  type BriefFacts,
  type BriefModelOutput,
  type BriefSourceFact,
  type ChatMessage,
  type IntentConfidence,
  type IntentSource,
  type PrBriefResponse,
  type ReviewFocusItem,
  type Risk,
  type SmartDiffRole,
} from '@devdigest/shared';
import { wrapUntrusted } from '@devdigest/reviewer-core';
import type { BriefRecord, PullRecord } from '../_shared/records.js';
import { classifyFile } from '../smart-diff/helpers.js';
import {
  MAX_HEADER_CHARS,
  MAX_HEADERS_PER_FILE,
  MAX_ISSUE_TITLE_CHARS,
  MAX_TITLE_CHARS,
  TRUNCATION_MARK,
} from './constants.js';

/**
 * M5 — PR Brief domain rules (pure; no I/O). Spec: specs/M5-pr-brief.md.
 * Builds the one model call's input from already-computed facts (never a diff
 * hunk body line), fits it to the token budget, and grounds the model output
 * in the PR's files and its Blast Radius map.
 */

// ---- types -------------------------------------------------------------------

/** An inclusive new-side line range of one hunk. */
export interface LineRange {
  start: number;
  end: number;
}

export type FileStatus = 'added' | 'removed' | 'modified' | 'unknown';

/** One changed file as the model sees it: stats, role and hunk headers, no code. */
export interface BriefFileInput {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  role: SmartDiffRole;
  headers: string[];
  ranges: LineRange[];
}

export interface BriefDoc {
  path: string;
  text: string;
}

export interface BriefIssue {
  ref: string;
  title: string | null;
}

export interface BriefIntentInput {
  summary: string;
  in_scope: string[];
  out_of_scope: string[];
  confidence: IntentConfidence;
}

export interface BriefInput {
  system: string;
  prNumber: number;
  title: string;
  body: string | null;
  intent: BriefIntentInput | null;
  intentFact: BriefSourceFact;
  issues: BriefIssue[];
  /** The Blast Radius when used or partial, else null. */
  blast: BlastRadius | null;
  blastFact: BriefSourceFact;
  files: BriefFileInput[];
  /** Changed files left out to fit the budget (stated in the message). */
  filesOmitted: number;
  docs: BriefDoc[];
}

/** One block of the prompt, with the exact text sent. */
export interface PromptComponent {
  name: string;
  text: string;
}

export interface BriefMessages {
  messages: ChatMessage[];
  components: PromptComponent[];
}

// ---- hunks and files -----------------------------------------------------------

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Hunk headers and new-side line ranges of a GitHub file patch. Only lines
 * starting with `@@ ` are read: a body line always starts with `+`, `-`, ` `
 * or `\`, so no code line can reach the result.
 */
export function hunkInfo(patch: string | null): { headers: string[]; ranges: LineRange[] } {
  const headers: string[] = [];
  const ranges: LineRange[] = [];
  if (!patch) return { headers, ranges };
  for (const line of patch.split('\n')) {
    if (!line.startsWith('@@ ')) continue;
    const m = HUNK_RE.exec(line);
    if (!m) continue;
    if (headers.length < MAX_HEADERS_PER_FILE) headers.push(line.slice(0, MAX_HEADER_CHARS));
    const start = Number(m[3]);
    const count = m[4] === undefined ? 1 : Number(m[4]);
    if (count > 0) ranges.push({ start, end: start + count - 1 });
  }
  return { headers, ranges };
}

/**
 * A file's status derived from its hunk headers (RV-1): first hunk `-0,0` →
 * added; every hunk `+0,0` → removed; otherwise modified; no hunks → unknown.
 */
export function fileStatus(patch: string | null): FileStatus {
  if (!patch) return 'unknown';
  const hunks = patch
    .split('\n')
    .filter((l) => l.startsWith('@@ '))
    .map((l) => HUNK_RE.exec(l))
    .filter((m): m is RegExpExecArray => m !== null);
  if (hunks.length === 0) return 'unknown';
  const first = hunks[0]!;
  if (first[1] === '0' && first[2] === '0') return 'added';
  if (hunks.every((m) => m[3] === '0' && m[4] === '0')) return 'removed';
  return 'modified';
}

export function toBriefFile(file: {
  path: string;
  additions: number;
  deletions: number;
  patch: string | null;
}): BriefFileInput {
  const { headers, ranges } = hunkInfo(file.patch);
  return {
    path: file.path,
    status: fileStatus(file.patch),
    additions: file.additions,
    deletions: file.deletions,
    role: classifyFile(file.path),
    headers,
    ranges,
  };
}

// ---- source facts ----------------------------------------------------------------

/** How the Blast Radius feeds the brief (AC-12). A thrown error is `unavailable/error`. */
export function blastFact(res: BlastRadiusResponse | Error): BriefSourceFact {
  if (res instanceof Error) return { status: 'unavailable', reason: 'error' };
  if (!res.degraded) return { status: 'used', reason: null };
  if (res.reason === 'index_partial' || res.reason === 'repo_too_large') {
    return { status: 'partial', reason: res.reason };
  }
  return { status: 'unavailable', reason: res.reason ?? 'no_data' };
}

/** How the stored intent feeds the brief (AC-12). */
export function intentFact(rec: { status: 'ok' | 'failed' } | null): BriefSourceFact {
  if (!rec) return { status: 'unavailable', reason: 'none' };
  if (rec.status === 'failed') return { status: 'unavailable', reason: 'failed' };
  return { status: 'used', reason: null };
}

/** Related issues the intent classifier read (reference + capped title). */
export function issuesFromSources(sources: readonly IntentSource[]): BriefIssue[] {
  return sources
    .filter((s) => s.kind === 'issue')
    .map((s) => ({ ref: s.ref, title: s.title ? s.title.slice(0, MAX_ISSUE_TITLE_CHARS) : null }));
}

/** Each path once, in agent order (R18, EC-21); `text: null` documents are missing. */
export function mergeDocPaths(
  perAgent: ReadonlyArray<ReadonlyArray<{ path: string; text: string | null }>>,
): { docs: BriefDoc[]; missing: string[] } {
  const seen = new Set<string>();
  const docs: BriefDoc[] = [];
  const missing: string[] = [];
  for (const agentDocs of perAgent) {
    for (const d of agentDocs) {
      if (seen.has(d.path)) continue;
      seen.add(d.path);
      if (d.text === null) missing.push(d.path);
      else docs.push({ path: d.path, text: d.text });
    }
  }
  return { docs, missing };
}

// ---- prompt ------------------------------------------------------------------------

function factNote(name: string, fact: BriefSourceFact): string {
  return `(${name} ${fact.status}${fact.reason ? `: ${fact.reason}` : ''}.)`;
}

function rangesText(ranges: readonly LineRange[]): string {
  return ranges.map((r) => (r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`)).join(', ');
}

/** Every caller of the blast map, flattened in map order. */
function blastCallers(blast: BlastRadius): { file: string; line: number; name: string; symbol: string }[] {
  return blast.downstream.flatMap((d) =>
    d.callers.map((c) => ({ file: c.file, line: c.line, name: c.name, symbol: d.symbol })),
  );
}

/**
 * Build the brief messages (AC-10). Every source gets its own untrusted block;
 * only the framing lines and the closing allow-list are trusted, and paths in
 * the allow-list are JSON-quoted so a path can't add a line.
 */
export function buildBriefMessages(input: BriefInput): BriefMessages {
  const components: PromptComponent[] = [{ name: 'system', text: input.system }];
  const sections: string[] = [
    `Write the PR Brief of pull request #${input.prNumber}. Answer with the schema fields only.`,
  ];
  const push = (name: string, framing: string, text: string) => {
    const block = wrapUntrusted(name, text);
    components.push({ name, text: block });
    sections.push(`${framing}\n${block}`);
  };

  const title = input.title.trim().slice(0, MAX_TITLE_CHARS);
  if (title) push('pr-title', '## PR title', title);

  const body = (input.body ?? '').trim();
  if (body) push('pr-description', '## PR description', body);
  else sections.push('## PR description\n(No description.)');

  if (input.intent) {
    const i = input.intent;
    push(
      'intent',
      '## Intent (derived earlier from the PR)',
      [
        `Summary: ${i.summary}`,
        `In scope: ${i.in_scope.join('; ') || '-'}`,
        `Out of scope: ${i.out_of_scope.join('; ') || '-'}`,
        `Confidence: ${i.confidence}`,
      ].join('\n'),
    );
  } else {
    sections.push(`## Intent\n${factNote('Intent', input.intentFact)}`);
  }

  if (input.issues.length > 0) {
    push(
      'related-issues',
      '## Related issues',
      input.issues.map((i) => `${i.ref}${i.title ? ` ${i.title}` : ''}`).join('\n'),
    );
  }

  if (input.blast) {
    const b = input.blast;
    const lines = [
      `Summary: ${b.summary}`,
      'Changed symbols:',
      ...b.changed_symbols.map((s) => `- ${s.name} (${s.kind}) in ${s.file}`),
      'Callers:',
      ...blastCallers(b).map((c) => `- ${c.file}:${c.line} ${c.name} ← ${c.symbol}`),
    ];
    const framing =
      input.blastFact.status === 'partial'
        ? `## Blast Radius ${factNote('Blast Radius', input.blastFact)} — callers may be missing`
        : '## Blast Radius';
    push('blast', framing, lines.join('\n'));
  } else {
    sections.push(`## Blast Radius\n${factNote('Blast Radius', input.blastFact)}`);
  }

  const fileLines = input.files.flatMap((f) => [
    `${f.path} · ${f.status} · +${f.additions} −${f.deletions} · ${f.role}`,
    ...f.headers.map((h) => `  ${h}`),
  ]);
  push('changed-files', '## Changed files (paths, stats and hunk headers; no code)', fileLines.join('\n'));
  if (input.filesOmitted > 0) {
    sections.push(`(${input.filesOmitted} more files not shown.)`);
  }

  if (input.docs.length > 0) {
    const docBlocks = input.docs.map((d) => {
      const block = wrapUntrusted(`doc:${d.path}`, d.text);
      components.push({ name: `doc:${d.path}`, text: block });
      return block;
    });
    sections.push(`## Attached documents\n${docBlocks.join('\n')}`);
  }

  const allow: string[] = input.files.map((f) =>
    f.ranges.length > 0
      ? `- ${JSON.stringify(f.path)}: new-side lines ${rangesText(f.ranges)}`
      : `- ${JSON.stringify(f.path)}: no new-side lines (use line 1)`,
  );
  if (input.blast) {
    const byFile = new Map<string, number[]>();
    for (const c of blastCallers(input.blast)) {
      if (input.files.some((f) => f.path === c.file)) continue;
      byFile.set(c.file, [...(byFile.get(c.file) ?? []), c.line]);
    }
    for (const [file, lines] of byFile) {
      allow.push(`- ${JSON.stringify(file)}: caller lines ${lines.join(', ')}`);
    }
  }
  const closing = [
    '## Allowed paths and lines',
    'Name only these paths in `file_refs` and `review_focus`, with lines from their ranges:',
    ...allow,
  ].join('\n');
  components.push({ name: 'allowed-paths', text: closing });
  sections.push(closing);

  return {
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: sections.join('\n\n') },
    ],
    components,
  };
}

// ---- budget --------------------------------------------------------------------------

export interface FittedBrief {
  messages: ChatMessage[];
  /** TokenCounter total of the system and user messages. */
  inputTokens: number;
  shortened: BriefFacts['shortened'];
  filesOmitted: number;
  /** The input actually sent. */
  input: BriefInput;
}

/** Largest n in [0, max] with fits(n) true, assuming fits is monotone; -1 when none. */
function largestFitting(max: number, fits: (n: number) => boolean): number {
  if (!fits(0)) return -1;
  let lo = 0;
  let hi = max;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function cut(text: string, chars: number): string {
  return chars >= text.length ? text : `${text.slice(0, chars)}${TRUNCATION_MARK}`;
}

/** Keep the first `k` callers of the map (in map order), dropping the rest. */
function keepCallers(blast: BlastRadius, k: number): BlastRadius {
  let left = k;
  return {
    ...blast,
    downstream: blast.downstream.map((d) => {
      const callers = d.callers.slice(0, Math.max(0, left));
      left -= callers.length;
      return { ...d, callers };
    }),
  };
}

/** A count as the notice shows it: `31,532`. */
function num(n: number): string {
  return n.toLocaleString('en-US');
}

/**
 * The `shortened` detail for attached documents, shown to the user as-is: how many were left
 * out (only when some were) and which one was cut, by how much. `whole` documents fit untouched;
 * `cut` is the next one, shortened, or null when it was left out too.
 */
export function docsCutDetail(
  total: number,
  whole: number,
  cut: { path: string; chars: number; of: number } | null,
): string {
  const kept = whole + (cut ? 1 : 0);
  const parts: string[] = [];
  if (kept === 0) parts.push(total === 1 ? 'left out the attached document' : `left out all ${num(total)} documents`);
  else if (kept < total) parts.push(`left out ${num(total - kept)} of ${num(total)} documents`);
  if (cut) parts.push(`${cut.path} cut to ${num(cut.chars)} of ${num(cut.of)} characters`);
  return parts.join('; ');
}

/**
 * Fit the input to `budget` tokens (AC-11), shortening in this order and
 * stopping as soon as it fits: attached documents (dropped from the last, then
 * the last kept one cut), the PR description, the changed-file list (largest
 * by additions + deletions kept), Blast callers. The intent is never cut.
 * Each step binary-searches by characters or items, so tokens are counted only
 * a few times per source.
 */
export function fitToBudget(
  input: BriefInput,
  count: (text: string) => number,
  budget: number,
): FittedBrief {
  const shortened: BriefFacts['shortened'] = [];
  const systemTokens = count(input.system);
  const measure = (i: BriefInput) => {
    const built = buildBriefMessages(i);
    return { built, tokens: systemTokens + count(built.messages[1]!.content) };
  };
  const fits = (i: BriefInput) => measure(i).tokens <= budget;
  const done = (i: BriefInput): FittedBrief => {
    const { built, tokens } = measure(i);
    return { messages: built.messages, inputTokens: tokens, shortened, filesOmitted: i.filesOmitted, input: i };
  };

  let cur = input;
  if (fits(cur)) return done(cur);

  // 1. attached documents
  if (cur.docs.length > 0) {
    const docs = cur.docs;
    const k = largestFitting(docs.length, (n) => fits({ ...cur, docs: docs.slice(0, n) }));
    if (k < 0) {
      shortened.push({ source: 'documents', detail: docsCutDetail(docs.length, 0, null) });
      cur = { ...cur, docs: [] };
    } else {
      const next = docs[k]!;
      const withCut = (chars: number) => ({
        ...cur,
        docs: [...docs.slice(0, k), { path: next.path, text: cut(next.text, chars) }],
      });
      // 0 characters = the document stays dropped, which fits (k documents fit).
      const chars = largestFitting(next.text.length - 1, (c) => c === 0 || fits(withCut(c)));
      shortened.push({
        source: 'documents',
        detail: docsCutDetail(
          docs.length,
          k,
          chars > 0 ? { path: next.path, chars, of: next.text.length } : null,
        ),
      });
      return done(chars > 0 ? withCut(chars) : { ...cur, docs: docs.slice(0, k) });
    }
  }

  // 2. PR description
  const body = (cur.body ?? '').trim();
  if (body) {
    const withBody = (c: number) => ({ ...cur, body: c > 0 ? cut(body, c) : null });
    const c = largestFitting(body.length - 1, (n) => fits(withBody(n)));
    shortened.push({
      source: 'description',
      detail:
        c > 0
          ? `cut to ${num(c)} of ${num(body.length)} characters`
          : `left out (${num(body.length)} characters)`,
    });
    cur = withBody(Math.max(0, c));
    if (c >= 0) return done(cur);
  }

  // 3. changed-file list: keep the largest files, in their original order
  if (cur.files.length > 0) {
    const files = cur.files;
    const bySize = files
      .map((f, idx) => ({ f, idx }))
      .sort((a, b) => b.f.additions + b.f.deletions - (a.f.additions + a.f.deletions) || a.idx - b.idx);
    const keepLargest = (n: number) => {
      const keep = new Set(bySize.slice(0, n).map((x) => x.idx));
      return {
        ...cur,
        files: files.filter((_, idx) => keep.has(idx)),
        filesOmitted: input.filesOmitted + files.length - n,
      };
    };
    const n = largestFitting(files.length - 1, (k) => fits(keepLargest(k)));
    const kept = Math.max(0, n);
    shortened.push({
      source: 'files',
      detail: `kept the ${num(kept)} largest of ${num(files.length)} files (by lines changed)`,
    });
    cur = keepLargest(kept);
    if (n >= 0) return done(cur);
  }

  // 4. Blast callers, dropped from the end
  if (cur.blast) {
    const blast = cur.blast;
    const total = blastCallers(blast).length;
    if (total > 0) {
      const n = largestFitting(total - 1, (k) => fits({ ...cur, blast: keepCallers(blast, k) }));
      const kept = Math.max(0, n);
      shortened.push({ source: 'callers', detail: `kept ${num(kept)} of ${num(total)} callers` });
      cur = { ...cur, blast: keepCallers(blast, kept) };
    }
  }
  return done(cur);
}

// ---- grounding -------------------------------------------------------------------------

export interface FileRef {
  path: string;
  start?: number;
  end?: number;
}

/** `path`, `path:n` or `path:n-m` (G-6). */
export function parseFileRef(ref: string): FileRef {
  const s = ref.trim();
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(s);
  if (!m) return { path: s };
  const start = Number(m[2]);
  return m[3] === undefined ? { path: m[1]!, start } : { path: m[1]!, start, end: Number(m[3]) };
}

/** Which paths the model may name, and their valid lines. */
export interface GroundingAllow {
  /** Every stored file of the PR. */
  files: Map<string, { ranges: LineRange[]; status: FileStatus }>;
  /** Caller files of the Blast Radius (only when used or partial) → their caller lines. */
  callers: Map<string, number[]>;
}

export function buildAllow(files: readonly BriefFileInput[], blast: BlastRadius | null): GroundingAllow {
  const allow: GroundingAllow = {
    files: new Map(files.map((f) => [f.path, { ranges: f.ranges, status: f.status }])),
    callers: new Map(),
  };
  if (blast) {
    for (const c of blastCallers(blast)) {
      allow.callers.set(c.file, [...(allow.callers.get(c.file) ?? []), c.line]);
    }
  }
  return allow;
}

export interface GroundedOutput {
  summary: string;
  risks: Risk[];
  review_focus: ReviewFocusItem[];
  dropped: BriefFacts['dropped'];
  lines_snapped: number;
}

function snapLine(line: number, file: string, allow: GroundingAllow): number {
  const pr = allow.files.get(file);
  if (pr) {
    if (pr.status === 'removed') return 1;
    if (pr.ranges.length === 0) return line < 1 ? 1 : line;
    if (pr.ranges.some((r) => line >= r.start && line <= r.end)) return line;
    const dist = (r: LineRange) => (line < r.start ? r.start - line : line - r.end);
    const nearest = pr.ranges.reduce((best, r) => (dist(r) < dist(best) ? r : best));
    return nearest.start;
  }
  const lines = allow.callers.get(file) ?? [];
  return lines.includes(line) ? line : (lines[0] ?? 1);
}

/**
 * Ground the model output (AC-13, AC-14): exact path matching against the PR's
 * files and the Blast callers; drop unknown refs, risks left without refs and
 * unknown focus items; snap focus lines into a hunk or onto a caller line.
 */
export function groundOutput(out: BriefModelOutput, allow: GroundingAllow): GroundedOutput {
  const known = (path: string) => allow.files.has(path) || allow.callers.has(path);
  const dropped = { risk_refs: 0, risks: 0, focus: 0 };
  let linesSnapped = 0;

  const risks: Risk[] = [];
  for (const r of out.risks) {
    const refs = r.file_refs.filter((ref) => known(parseFileRef(ref).path));
    dropped.risk_refs += r.file_refs.length - refs.length;
    if (refs.length === 0) {
      dropped.risks += 1;
      continue;
    }
    risks.push({ ...r, file_refs: refs });
  }

  const review_focus: ReviewFocusItem[] = [];
  for (const item of out.review_focus) {
    if (!known(item.file)) {
      dropped.focus += 1;
      continue;
    }
    const line = snapLine(item.line, item.file, allow);
    if (line !== item.line) linesSnapped += 1;
    review_focus.push({ ...item, line });
  }

  return { summary: out.summary, risks, review_focus, dropped, lines_snapped: linesSnapped };
}

// ---- response ---------------------------------------------------------------------------

/** The stored row as an API response; a row that fails `PrBrief` is no brief (EC-20). */
export function toResponse(record: BriefRecord | null, pull: Pick<PullRecord, 'headSha'>): PrBriefResponse {
  if (!record) return { brief: null, stale: false };
  const parsed = PrBrief.safeParse(record.json);
  if (!parsed.success) return { brief: null, stale: false };
  return { brief: parsed.data, stale: parsed.data.head_sha !== pull.headSha };
}
