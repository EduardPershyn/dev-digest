/* ProjectContextView — /repos/:repoId/context (M5, specs/M5-project-context.md).
   A read-only browser of the repository's Markdown documents: the list with
   type and token count, and for the selected one its rendered text and the
   agents and skills that have it attached for this repository. Attaching
   happens only in the agent and skill Context tabs (R21); there is no edit,
   upload or delete (G-1). */
"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { ContextDocListItem } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { ContextDocPreview } from "@/components/context-docs-picker";
import { RepoNotFound } from "@/components/repo-not-found";
import { useContextDocs } from "@/lib/hooks/context";
import { buildContextRows, filterContextRows } from "@/lib/project-context";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { s } from "./styles";

export function ProjectContextView() {
  const t = useTranslations("context");
  const { repoId } = useParams<{ repoId: string }>();
  const { activeRepo } = useActiveRepo();
  const repoNotFound = useRepoNotFound(repoId);
  const { data, isLoading, isError, refetch } = useContextDocs(repoId);
  const [filter, setFilter] = React.useState("");
  const [selected, setSelected] = React.useState<string | null>(null);

  const crumb = [{ label: t("page.crumbLab") }, { label: t("page.crumb") }];
  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <div style={s.page}>
        <div style={s.header}>
          <h1 style={s.h1}>
            {t("page.heading")}
            <span className="mono">{activeRepo?.full_name ?? t("page.repoFallback")}</span>
          </h1>
          <p style={s.subtitle}>{t("page.subtitle")}</p>
        </div>
        {isLoading && <Skeleton height={200} />}
        {isError && <ErrorState body={t("loadError")} onRetry={() => void refetch()} />}
        {data && !data.cloned && <EmptyState icon="GitBranch" title={t("notCloned.title")} body={t("notCloned.body")} />}
        {data && data.cloned && data.docs.length === 0 && (
          <EmptyState icon="FileText" title={t("empty.title")} body={t("empty.body", { roots: data.roots.join(", ") })} />
        )}
        {data && data.cloned && data.docs.length > 0 && (
          <DocBrowser
            repoId={repoId}
            docs={data.docs}
            roots={data.roots}
            truncated={data.truncated}
            filter={filter}
            onFilter={setFilter}
            selected={selected ?? buildContextRows([], data.docs)[0]?.path ?? null}
            onSelect={setSelected}
          />
        )}
      </div>
    </AppShell>
  );
}

function DocBrowser({
  repoId,
  docs,
  roots,
  truncated,
  filter,
  onFilter,
  selected,
  onSelect,
}: {
  repoId: string;
  docs: ContextDocListItem[];
  roots: string[];
  truncated: boolean;
  filter: string;
  onFilter: (q: string) => void;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const t = useTranslations("context");
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const rows = buildContextRows([], docs);
  const visible = filterContextRows(rows, filter);
  const total = docs.reduce((n, d) => n + d.tokens, 0);
  const current = selected ? byPath.get(selected) : undefined;

  return (
    <>
      <div style={{ ...s.meta, marginTop: 0, marginBottom: 14 }}>
        <span>{t("page.summary", { count: docs.length, tokens: total })}</span>
        <span className="mono">{t("page.roots", { roots: roots.join(", ") })}</span>
        {truncated && <span>{t("picker.truncated", { max: docs.length })}</span>}
      </div>
      <div style={s.split}>
        <div style={s.listCol}>
          <div style={s.filter}>
            <Icon.Search size={12} style={{ color: "var(--text-muted)" }} />
            <input
              value={filter}
              onChange={(e) => onFilter(e.target.value)}
              placeholder={t("picker.filter")}
              aria-label={t("picker.filter")}
              style={s.filterInput}
            />
          </div>
          {filter.trim() && visible.length === 0 && <div style={s.muted}>{t("picker.noMatch", { q: filter.trim() })}</div>}
          <ul style={s.list} aria-label={t("page.listLabel")}>
            {visible.map((row) => {
              const usedBy = byPath.get(row.path)?.used_by;
              const count = (usedBy?.agents.length ?? 0) + (usedBy?.skills.length ?? 0);
              return (
                <li key={row.path} data-testid="context-page-row" aria-label={row.path}>
                  <button
                    type="button"
                    aria-pressed={row.path === selected}
                    title={row.path}
                    onClick={() => onSelect(row.path)}
                    style={s.rowBtn(row.path === selected)}
                  >
                    <Icon.FileText size={14} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                    <span style={s.rowText}>
                      <span className="mono" style={s.rowName}>
                        {row.name}
                      </span>
                      <span className="mono" style={s.rowFolder}>
                        {row.folder || t("picker.rootFolder")}
                      </span>
                    </span>
                    {row.type && <Badge>{t(`type.${row.type}`)}</Badge>}
                    <span className="mono" style={s.rowMeta}>
                      {t("picker.rowTokens", { tokens: row.tokens })}
                    </span>
                    <span style={s.rowMeta}>{t("page.usedByCount", { count })}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <section style={s.pane} data-testid="context-page-preview" aria-label={current?.path ?? t("page.selectHint")}>
          {current ? (
            <>
              <div className="mono" style={s.paneTitle}>
                {current.path}
              </div>
              <UsedBy doc={current} />
              <ContextDocPreview repoId={repoId} path={current.path} />
            </>
          ) : (
            <div style={s.muted}>{t("page.selectHint")}</div>
          )}
        </section>
      </div>
    </>
  );
}

/** Agents and skills that have the document attached for this repository, listed apart (G-8). */
function UsedBy({ doc }: { doc: ContextDocListItem }) {
  const t = useTranslations("context");
  const { agents, skills } = doc.used_by;
  return (
    <div style={s.usedBy}>
      <span style={s.usedByLabel}>{t("page.usedBy")}</span>
      {agents.length === 0 && skills.length === 0 && <span style={s.muted}>{t("page.usedByNone")}</span>}
      {agents.length > 0 && (
        <div style={s.usedByLine}>
          <span style={s.usedByKind}>{t("page.agents")}</span>
          {agents.map((a) => (
            <Link key={a.id} href={`/agents/${a.id}?tab=context`} style={s.link}>
              {a.name}
            </Link>
          ))}
        </div>
      )}
      {skills.length > 0 && (
        <div style={s.usedByLine}>
          <span style={s.usedByKind}>{t("page.skills")}</span>
          {skills.map((sk) => (
            <Link key={sk.id} href={`/skills/${sk.id}?tab=context`} className="mono" style={s.link}>
              {sk.name}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
