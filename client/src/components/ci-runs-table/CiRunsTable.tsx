/* CiRunsTable — CI runs ingested from GitHub Actions (SPEC-04), shared by the
   agent CI tab (AC-23) and the CI Runs page (AC-26): repository, PR, agent,
   status as text, findings, cost, duration and a link to the GitHub run. Newest
   first. Run data comes from GitHub, so it is rendered as text and a link is
   shown only for an https://github.com/ URL. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiRun } from "@devdigest/shared";
import { formatCost, formatDuration, NO_VALUE, safeGithubUrl, statusLabelKey } from "@/lib/ci";
import { s, statusColor } from "./styles";

/** Newest first by start time (unknown last), then by GitHub run id. */
function newestFirst(runs: ReadonlyArray<CiRun>): CiRun[] {
  return [...runs].sort((a, b) => {
    const ta = a.ran_at ? Date.parse(a.ran_at) : -Infinity;
    const tb = b.ran_at ? Date.parse(b.ran_at) : -Infinity;
    return tb === ta ? b.github_run_id - a.github_run_id : tb - ta;
  });
}

export function CiRunsTable({ runs }: { runs: ReadonlyArray<CiRun> }) {
  const t = useTranslations("ci.runs");
  const tCi = useTranslations("ci");

  return (
    <div style={s.wrap}>
      <table style={s.table}>
        <thead>
          <tr>
            <th style={s.th}>{t("table.repo")}</th>
            <th style={s.th}>{t("table.pr")}</th>
            <th style={s.th}>{t("table.agent")}</th>
            <th style={s.th}>{t("table.status")}</th>
            <th style={s.thNum}>{t("table.findings")}</th>
            <th style={s.thNum}>{t("table.cost")}</th>
            <th style={s.thNum}>{t("table.duration")}</th>
            <th style={s.th}>{t("table.run")}</th>
          </tr>
        </thead>
        <tbody>
          {newestFirst(runs).map((run) => {
            const href = safeGithubUrl(run.github_url);
            return (
              <tr key={run.id} style={s.tr}>
                <td className="mono" style={s.td}>
                  {run.repo}
                </td>
                <td className="mono" style={s.td}>
                  {run.pr_number != null ? `#${run.pr_number}` : NO_VALUE}
                </td>
                <td style={s.td}>
                  <span style={run.agent_name ? undefined : s.muted}>{run.agent_name ?? t("deletedAgent")}</span>
                  {run.agent_mismatch && run.artifact_agent && (
                    <span style={s.note}>{t("mismatch", { agent: run.artifact_agent })}</span>
                  )}
                </td>
                <td style={s.td}>
                  <span style={{ ...s.status, color: statusColor[run.status] }}>{tCi(statusLabelKey(run.status))}</span>
                  {run.reason && <span style={s.note}>{run.reason}</span>}
                </td>
                <td className="tnum" style={s.tdNum}>
                  {run.findings_count ?? NO_VALUE}
                  {run.blockers != null && run.blockers > 0 && (
                    <span style={s.note}>{t("blockers", { count: run.blockers })}</span>
                  )}
                </td>
                <td className="tnum" style={s.tdNum}>
                  {formatCost(run.cost_usd)}
                </td>
                <td className="tnum" style={s.tdNum}>
                  {formatDuration(run.duration_ms)}
                </td>
                <td style={s.td}>
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer" style={s.link}>
                      {t("openRun")}
                    </a>
                  ) : (
                    <span style={s.muted}>{t("noLink")}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
