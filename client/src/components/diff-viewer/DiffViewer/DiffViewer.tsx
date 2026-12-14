/* DiffViewer — basic GitHub-style unified diff viewer. Renders real PrFile.patch
   (unified-diff text from the F1 API) as a list of collapsible FileCards.
   Optional inline comments (Files changed tab): hover a line → "+" → comment,
   posted live to GitHub; existing GitHub review comments render inline.
   Optional review findings (M3): line strip + label, cards under the line. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { PrFile } from "@/lib/types";
import { type DiffCommentApi } from "../comments";
import { type DiffFindingApi } from "../findings";
import { s } from "../styles";
import { FileCard } from "../FileCard";
import type { DiffFocus } from "../FileCard/FileCard";

export function DiffViewer({
  files,
  commenting,
  findings,
  focus,
}: {
  files: PrFile[];
  commenting?: DiffCommentApi;
  /** M3 — review findings rendered inside the diff (optional). */
  findings?: DiffFindingApi;
  /** M5 — the file (and line) to open and scroll to (optional). */
  focus?: DiffFocus | null;
}) {
  const t = useTranslations("shell");
  if (!files || files.length === 0) {
    return <div style={s.empty}>{t("diffViewer.noChangedFiles")}</div>;
  }
  return (
    <div style={s.list}>
      {files.map((f, i) => (
        <FileCard key={i} file={f} commenting={commenting} findings={findings} focus={focus} />
      ))}
    </div>
  );
}
