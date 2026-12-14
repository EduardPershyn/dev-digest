/* ReviewFocus — the places to read first, in stored (priority) order (AC-6, AC-7). Each item
   is a button named `path:line — reason` that opens the file on Files changed. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { ReviewFocusItem } from "@devdigest/shared";
import { s } from "../../styles";

interface ReviewFocusProps {
  items: ReviewFocusItem[];
  onOpenFile: (path: string, line: number | null) => void;
}

export function ReviewFocus({ items, onOpenFile }: ReviewFocusProps) {
  const t = useTranslations("brief");
  return (
    <section aria-label={t("block.reviewFocus")}>
      <div style={s.blockTitle}>
        <Icon.Target size={13} />
        {t("block.reviewFocus")}
        <Badge>{t("focusCount", { count: items.length })}</Badge>
      </div>
      {items.length === 0 ? (
        <div style={s.muted}>{t("noFocus")}</div>
      ) : (
        <ol style={s.list}>
          {items.map((item, i) => (
            <li key={`${i}-${item.file}:${item.line}`}>
              <button
                type="button"
                style={s.focusItem}
                aria-label={`${item.file}:${item.line} — ${item.reason}`}
                onClick={() => onOpenFile(item.file, item.line)}
              >
                <span style={s.focusIndex}>{i + 1}</span>
                <span style={s.focusPath}>{`${item.file}:${item.line}`}</span>
                <span>{`— ${item.reason}`}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
