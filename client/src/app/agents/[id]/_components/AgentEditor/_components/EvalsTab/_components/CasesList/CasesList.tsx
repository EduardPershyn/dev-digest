/* CasesList — the agent's eval cases (SPEC-03 AC-9): name, source PR, confirmed
   must_find / must_not_flag counts, a Draft label and the dataset version.
   Long names and PRs are truncated with the full text in a tooltip (EC-20). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalCaseSummary } from "@devdigest/shared";
import { useEvalCases } from "@/lib/hooks/evals";
import { ApiError } from "@/lib/api";
import { s } from "./styles";

export function CasesList({
  agentId,
  openCaseId,
  onOpen,
}: {
  agentId: string;
  openCaseId: string | null;
  onOpen: (caseId: string) => void;
}) {
  const t = useTranslations("eval.evalsTab");
  const { data, isPending, error } = useEvalCases(agentId);

  const sourceLabel = (c: EvalCaseSummary) => {
    if (!c.source_pr) return t("sourceSeed");
    const pr = `${c.source_pr.repo_full_name}#${c.source_pr.number}`;
    return c.source_pr.id ? pr : `${pr} (${t("sourceDeleted")})`;
  };

  return (
    <section>
      <div style={s.header}>
        <h3 style={s.h3}>{t("casesHeading")}</h3>
        {data && <span style={s.version}>{t("datasetVersion", { version: data.dataset_version })}</span>}
      </div>

      {isPending && <div style={s.muted}>{t("loadingCases")}</div>}
      {error && (
        <div role="alert" style={s.error}>
          {error instanceof ApiError ? error.message : String(error)}
        </div>
      )}
      {data && data.cases.length === 0 && <div style={s.muted}>{t("emptyCases")}</div>}

      {data && data.cases.length > 0 && (
        <table style={s.table}>
          <thead>
            <tr>
              <th style={{ ...s.th, ...s.thName }}>{t("casesColumns.name")}</th>
              <th style={s.th}>{t("casesColumns.sourcePr")}</th>
              <th style={s.th}>{t("casesColumns.mustFind")}</th>
              <th style={s.th}>{t("casesColumns.mustNotFlag")}</th>
              <th style={s.th}>{t("casesColumns.state")}</th>
            </tr>
          </thead>
          <tbody>
            {data.cases.map((c) => (
              <tr key={c.id} style={s.row(c.id === openCaseId)}>
                <td style={s.td}>
                  <button type="button" style={s.nameBtn} title={c.name} onClick={() => onOpen(c.id)}>
                    {c.name}
                  </button>
                </td>
                <td style={{ ...s.td, ...s.truncate }} title={sourceLabel(c)}>
                  {sourceLabel(c)}
                </td>
                <td style={{ ...s.td, ...s.num }}>{c.must_find_count}</td>
                <td style={{ ...s.td, ...s.num }}>{c.must_not_flag_count}</td>
                <td style={s.td}>{c.has_draft && <span style={s.draft}>{t("draft")}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
