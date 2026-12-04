/* ContextDocsPicker — M5 (specs/M5-project-context.md). The repository's
   Markdown documents as rows to attach to an agent or a skill, in order: count,
   token total, filter, Preview, move up / down and drag. Shared by the agent
   and the skill Context tab (a route section can't import a sibling's
   _components [S5]). The owner's saved paths and the save come from the tab;
   every change calls `onSave` with the whole ordered list. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Drawer, EmptyState, ErrorState, Icon, Markdown, Skeleton, Checkbox } from "@devdigest/ui";
import { useContextDoc, useContextDocs } from "@/lib/hooks/context";
import {
  attachedPaths,
  buildContextRows,
  filterContextRows,
  moveAttached,
  sumTokens,
  toggleAttached,
  type ContextRow,
} from "@/lib/project-context";
import { s } from "./styles";

export interface ContextDocsPickerProps {
  repoId: string | null;
  /** The owner's saved paths for this repository, in order; undefined while they load. */
  attached: string[] | undefined;
  /** The owner's saved paths failed to load. */
  attachedError?: boolean;
  onRetryAttached?: () => void;
  /** Called with the whole ordered list after every tick, untick or move. */
  onSave: (paths: string[]) => void;
  saving?: boolean;
  /** The last save failed (the tab keeps the previous selection). */
  saveError?: boolean;
  /** Show what the selection serializes to in the prompt (G-2, skill tab). */
  serialization?: boolean;
}

export function ContextDocsPicker({
  repoId,
  attached,
  attachedError = false,
  onRetryAttached,
  onSave,
  saving = false,
  saveError = false,
  serialization = false,
}: ContextDocsPickerProps) {
  const t = useTranslations("context");
  const docs = useContextDocs(repoId);
  const [filter, setFilter] = React.useState("");
  const [preview, setPreview] = React.useState<string | null>(null);
  const [dragFrom, setDragFrom] = React.useState<number | null>(null);
  const [dragOver, setDragOver] = React.useState<number | null>(null);

  if (!repoId) return <EmptyState icon="GitBranch" title={t("noRepo.title")} body={t("noRepo.body")} />;
  if (docs.isError || attachedError) {
    return (
      <ErrorState
        body={t("loadError")}
        onRetry={() => {
          void docs.refetch();
          onRetryAttached?.();
        }}
      />
    );
  }
  if (!docs.data || attached === undefined) return <Skeleton height={160} />;
  if (!docs.data.cloned) return <EmptyState icon="GitBranch" title={t("notCloned.title")} body={t("notCloned.body")} />;

  const rows = buildContextRows(attached, docs.data.docs);
  const visible = filterContextRows(rows, filter);
  const saved = attachedPaths(rows);
  const q = filter.trim();

  const toggle = (path: string, on: boolean) => onSave(toggleAttached(saved, path, on));
  const move = (from: number, to: number) => onSave(moveAttached(saved, from, to));
  const endDrag = () => {
    setDragFrom(null);
    setDragOver(null);
  };

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <Badge color="var(--accent-text)" bg="var(--accent-bg)">
          {t("picker.count", { attached: saved.length, total: rows.length })}
        </Badge>
        <span className="mono" style={s.tokens} aria-live="polite">
          {t("picker.tokens", { tokens: sumTokens(rows) })}
        </span>
        <span style={s.spacer} />
        <div style={s.filter}>
          <Icon.Search size={12} style={{ color: "var(--text-muted)" }} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("picker.filter")}
            aria-label={t("picker.filter")}
            style={s.filterInput}
          />
        </div>
      </div>
      {docs.data.truncated && <div style={s.note}>{t("picker.truncated", { max: docs.data.docs.length })}</div>}
      {saveError && (
        <div role="alert" style={s.error}>
          {t("picker.saveError")}
        </div>
      )}

      {rows.length === 0 && (
        <EmptyState icon="FileText" title={t("empty.title")} body={t("empty.body", { roots: docs.data.roots.join(", ") })} />
      )}
      {rows.length > 0 && q && visible.length === 0 && <div style={s.note}>{t("picker.noMatch", { q })}</div>}

      <div style={s.list} role="list">
        {visible.map((row) => {
          const i = row.attached ? saved.indexOf(row.path) : -1;
          const draggable = row.attached && !q;
          return (
            <div
              key={row.path}
              role="listitem"
              aria-label={row.path}
              data-testid="context-doc-row"
              draggable={draggable}
              onDragStart={() => draggable && setDragFrom(i)}
              onDragOver={(e) => {
                if (dragFrom === null || !row.attached) return;
                e.preventDefault();
                setDragOver(i);
              }}
              onDragLeave={() => setDragOver((o) => (o === i ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null && row.attached && dragFrom !== i) move(dragFrom, i);
                endDrag();
              }}
              onDragEnd={endDrag}
              style={s.row(row.attached && dragOver === i, row.attached)}
            >
              <span style={s.handle(draggable)} title={t("picker.dragHandle", { path: row.path })} aria-hidden>
                <Icon.Menu size={14} />
              </span>
              <Checkbox
                checked={row.attached}
                onChange={(on) => toggle(row.path, on)}
                label={<span style={s.srOnly}>{row.path}</span>}
              />
              <RowPath row={row} />
              <RowBadge row={row} />
              {!row.missing && (
                <span className="mono" style={s.rowTokens}>
                  {t("picker.rowTokens", { tokens: row.tokens })}
                </span>
              )}
              {!row.missing && (
                <button
                  type="button"
                  style={s.iconBtn}
                  aria-label={t("picker.previewLabel", { path: row.path })}
                  title={t("picker.preview")}
                  onClick={() => setPreview(row.path)}
                >
                  <Icon.Eye size={13} />
                </button>
              )}
              {row.attached ? (
                <>
                  <button
                    type="button"
                    style={s.iconBtn}
                    aria-label={t("picker.moveUp", { path: row.path })}
                    disabled={i === 0 || saving}
                    onClick={() => move(i, i - 1)}
                  >
                    <Icon.ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    style={s.iconBtn}
                    aria-label={t("picker.moveDown", { path: row.path })}
                    disabled={i === saved.length - 1 || saving}
                    onClick={() => move(i, i + 1)}
                  >
                    <Icon.ArrowDown size={13} />
                  </button>
                </>
              ) : (
                <>
                  <span style={s.iconSlot} />
                  <span style={s.iconSlot} />
                </>
              )}
            </div>
          );
        })}
      </div>

      {serialization && <Serialization paths={saved} tokens={sumTokens(rows)} />}

      {preview && (
        <Drawer width={720} title={<span className="mono">{preview}</span>} onClose={() => setPreview(null)}>
          <ContextDocPreview repoId={repoId} path={preview} />
        </Drawer>
      )}
    </div>
  );
}

/** File name (full path in the tooltip, G-9) and folder. */
function RowPath({ row }: { row: ContextRow }) {
  const t = useTranslations("context");
  return (
    <span style={s.pathCell} title={row.path}>
      <span className="mono" style={s.name} title={row.path}>
        {row.name}
      </span>
      <span className="mono" style={s.folder}>
        {row.folder || t("picker.rootFolder")}
      </span>
    </span>
  );
}

/** Type badge as text (NFR-4: not colour alone), or "missing" (AC-25). */
function RowBadge({ row }: { row: ContextRow }) {
  const t = useTranslations("context");
  if (row.missing || !row.type) {
    return (
      <span title={t("picker.missingHint", { path: row.path })}>
        <Badge color="var(--warn)" bg="var(--warn-bg)" icon="AlertTriangle">
          {t("picker.missing")}
        </Badge>
      </span>
    );
  }
  return <Badge>{t(`type.${row.type}`)}</Badge>;
}

/** What the selection adds to the prompt: the heading, the ordered paths and the cost (G-2). */
function Serialization({ paths, tokens }: { paths: string[]; tokens: number }) {
  const t = useTranslations("context");
  const body = paths.length > 0 ? paths.map((p) => `- ${p}`).join("\n") : t("picker.serialization.none");
  return (
    <div style={s.serialization} data-testid="context-serialization">
      <div style={s.serializationTitle}>{t("picker.serialization.title")}</div>
      <pre className="mono" style={s.serializationPre}>
        {`${t("picker.serialization.heading")}\n${body}\n\n${t("picker.tokens", { tokens })}`}
      </pre>
    </div>
  );
}

/**
 * One document's current text rendered as Markdown with its token count. The
 * `Markdown` primitive has no `rehype-raw`, so raw HTML stays inert text (AC-10).
 * Also used by the read-only Project Context page.
 */
export function ContextDocPreview({ repoId, path }: { repoId: string; path: string }) {
  const t = useTranslations("context");
  const { data, isLoading, isError, refetch } = useContextDoc(repoId, path);
  if (isLoading) return <Skeleton height={160} />;
  if (isError || !data) return <ErrorState body={t("preview.loadError")} onRetry={() => void refetch()} />;
  return (
    <div>
      <div style={s.previewMeta}>
        <span className="mono">{t("preview.tokens", { tokens: data.tokens })}</span>
        <span>{t(`type.${data.type}`)}</span>
      </div>
      {data.text.trim() ? (
        <div className="skill-md" style={s.previewBody}>
          <Markdown>{data.text}</Markdown>
        </div>
      ) : (
        <div style={s.note}>{t("preview.empty")}</div>
      )}
    </div>
  );
}
