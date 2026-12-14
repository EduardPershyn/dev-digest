/* FileCard — one collapsible file in the diff: header (path, findings dot,
   +/- stat, comment count) and, when open, its parsed lines plus any outdated
   comments and review findings outside the patch. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { FindingRecord } from "@devdigest/shared";
import type { PrFile } from "@/lib/types";
import { AUTO_EXPAND_MAX_LINES } from "../constants";
import { parsePatch, type Line } from "../helpers";
import {
  buildThreads,
  keysForLine,
  partitionThreads,
  type CommentThread,
  type DiffCommentApi,
} from "../comments";
import { type DiffFindingApi, findingKey, partitionFindings } from "../findings";
import { s, fs, chevronFor } from "../styles";
import { CodeLine } from "../CodeLine";
import { OutdatedComments } from "../OutdatedComments";
import { OutOfPatchFindings } from "../OutOfPatchFindings";

/** Threads anchored to a given parsed line (RIGHT=new, LEFT=old). */
function threadsForLine(ln: Line, matched: Map<string, CommentThread[]>): CommentThread[] {
  if (matched.size === 0) return [];
  const out: CommentThread[] = [];
  for (const key of keysForLine(ln)) {
    const list = matched.get(key);
    if (list) out.push(...list);
  }
  return out;
}

const NO_FINDINGS: FindingRecord[] = [];

/** M5 — the file (and line) a brief link opened on Files changed. */
export interface DiffFocus {
  path: string;
  line: number | null;
}

/** Findings anchored to a parsed line (new side only, see `findingKey`). */
function findingsForLine(ln: Line, matched: Map<string, FindingRecord[]>): FindingRecord[] | undefined {
  if (matched.size === 0) return undefined;
  if ((ln.kind !== "add" && ln.kind !== "ctx") || ln.newNo == null) return undefined;
  const key = findingKey({ start_line: ln.newNo });
  return key ? matched.get(key) : undefined;
}

export function FileCard({
  file,
  commenting,
  findings,
  focus,
}: {
  file: PrFile;
  commenting?: DiffCommentApi;
  findings?: DiffFindingApi;
  /** M5 — when it names this file, the card opens, is outlined and scrolls into view. */
  focus?: DiffFocus | null;
}) {
  const t = useTranslations("shell");
  const focused = focus?.path === file.path;
  const focusLine = focused ? focus!.line : null;
  const [open, setOpen] = React.useState(
    focused || (file.additions ?? 0) + (file.deletions ?? 0) <= AUTO_EXPAND_MAX_LINES
  );
  // A new focus on this card opens it once; the user may still collapse it afterwards.
  const focusKey = focused ? `${file.path}:${focusLine ?? ""}` : null;
  const [seenFocus, setSeenFocus] = React.useState(focusKey);
  if (focusKey !== seenFocus) {
    setSeenFocus(focusKey);
    if (focusKey) setOpen(true);
  }
  const lines = React.useMemo(() => parsePatch(file.patch), [file.patch]);
  const cardRef = React.useRef<HTMLDivElement>(null);

  // Bring the target into view: its highlighted line when shown, else the card's top.
  React.useEffect(() => {
    if (!focusKey || !cardRef.current) return;
    const line = cardRef.current.querySelector<HTMLElement>("[data-focus-line]");
    if (line) line.scrollIntoView({ block: "center" });
    else cardRef.current.scrollIntoView({ block: "start" });
  }, [focusKey]);

  // Group this file's comments into threads, then split into ones we can anchor
  // to a rendered line vs. "outdated" (GitHub dropped the line / it's not here).
  const renderedKeys = React.useMemo(() => {
    const keys = new Set<string>();
    for (const ln of lines) for (const k of keysForLine(ln)) keys.add(k);
    return keys;
  }, [lines]);

  const comments = commenting?.comments;
  const { matched, outdated } = React.useMemo(() => {
    if (!comments) return { matched: new Map<string, CommentThread[]>(), outdated: [] };
    const fileThreads = buildThreads(comments.filter((c) => c.path === file.path));
    return partitionThreads(fileThreads, renderedKeys);
  }, [comments, file.path, renderedKeys]);

  // Review findings on this file: anchored under `RIGHT:start_line`, or listed
  // at the end of the card when that line is not part of the patch.
  const allFindings = findings?.findings;
  const { matched: findingsByKey, outOfPatch } = React.useMemo(
    () =>
      partitionFindings(
        (allFindings ?? NO_FINDINGS).filter((f) => f.file === file.path),
        renderedKeys,
      ),
    [allFindings, file.path, renderedKeys],
  );
  const flagged = !!findings?.flaggedPaths.has(file.path);

  const commentCount = commenting
    ? commenting.comments.filter((c) => c.path === file.path).length
    : 0;

  return (
    <div
      ref={cardRef}
      style={focused ? { ...s.fileCard, ...s.fileCardFocus } : s.fileCard}
      data-focus-file={focused ? file.path : undefined}
    >
      <div onClick={() => setOpen((o) => !o)} style={s.fileHeader}>
        <Icon.ChevronRight size={13} style={chevronFor(open)} />
        <Icon.FileText size={14} style={s.fileIcon} />
        <span className="mono" style={s.filePath}>
          {file.path}
        </span>
        {flagged && findings && (
          <span
            role="img"
            aria-label={findings.labels.findingDot}
            title={findings.labels.findingDot}
            style={fs.dot}
          />
        )}
        <span className="mono tnum" style={s.fileStat}>
          <span style={s.addText}>+{file.additions}</span>{" "}
          <span style={s.delText}>−{file.deletions}</span>
        </span>
        {commentCount > 0 && (
          <span
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-muted)" }}
          >
            <Icon.MessageSquare size={12} />
            {commentCount}
          </span>
        )}
      </div>
      {open && (
        <div style={s.fileBody}>
          {lines.length === 0 ? (
            <div style={s.noDiff}>{t("diffViewer.noDiffText")}</div>
          ) : (
            lines.map((ln, i) => (
              <CodeLine
                key={i}
                ln={ln}
                path={file.path}
                threads={threadsForLine(ln, matched)}
                commenting={commenting}
                lineFindings={findingsForLine(ln, findingsByKey)}
                findings={findings}
                highlight={
                  focusLine != null &&
                  (ln.kind === "add" || ln.kind === "ctx") &&
                  ln.newNo === focusLine
                }
              />
            ))
          )}
          {commenting && commenting.showComments && <OutdatedComments threads={outdated} />}
          {findings && findings.show && (
            <OutOfPatchFindings findings={outOfPatch} api={findings} />
          )}
        </div>
      )}
    </div>
  );
}
