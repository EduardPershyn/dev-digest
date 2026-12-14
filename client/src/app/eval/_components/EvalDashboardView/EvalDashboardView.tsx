/* /eval — Eval Dashboard (SPEC-03 AC-29, AC-31, R11): the workspace's 20 most
   recent eval runs across all agents, newest first, with status as text (failure
   reason on hover), the run's configuration and metrics, and a link to the
   agent's Evals tab. Polls every 5 s while a run is queued or running
   (useRecentEvalRuns). */
"use client";

import React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { EvalRun } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { formatCost } from "@/components/run-cost-badge";
import { useRecentEvalRuns } from "@/lib/hooks/evals";
import { evalsTabHref, formatMetric, newestFirst } from "@/lib/evals";
import { ApiError } from "@/lib/api";
import { s } from "./styles";

/** Rows shown (the route's cap, AC-31). */
const LIMIT = 20;

const COLUMNS = [
  "agent",
  "ranAt",
  "status",
  "model",
  "agentVersion",
  "datasetVersion",
  "recall",
  "precision",
  "grounding",
  "passed",
  "cost",
] as const;

export function EvalDashboardView() {
  const t = useTranslations("eval");
  const format = useFormatter();
  const { data, isPending, error } = useRecentEvalRuns();
  const runs = data ? newestFirst(data).slice(0, LIMIT) : [];

  const passed = (r: EvalRun) =>
    r.metrics ? t("evalsTab.runs.passed", { passed: r.metrics.cases_passed, total: r.metrics.cases_total }) : "—";

  return (
    <AppShell crumb={[{ label: t("page.crumbSkillsLab") }, { label: t("page.crumbEvalDashboard") }]}>
      <div style={s.page}>
        <h1 style={s.h1}>{t("dashboard.defaultTitle")}</h1>
        <p style={s.subtitle}>{t("dashboard.subtitle", { limit: LIMIT })}</p>

        {isPending && <div style={s.muted}>{t("dashboard.loading")}</div>}
        {error && (
          <div role="alert" style={s.error}>
            {t("dashboard.loadError", { message: error instanceof ApiError ? error.message : String(error) })}
          </div>
        )}
        {data && runs.length === 0 && <div style={s.muted}>{t("dashboard.noRuns")}</div>}

        {runs.length > 0 && (
          <div style={s.card}>
            <table style={s.table}>
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c} style={s.th}>
                      {t(`dashboard.table.${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td style={s.td}>
                      <Link href={evalsTabHref(r.agent_id)} style={s.agentLink} title={r.agent_name}>
                        {r.agent_name}
                      </Link>
                    </td>
                    <td style={s.td} title={r.created_at}>
                      {format.relativeTime(new Date(r.created_at))}
                    </td>
                    <td style={s.td}>
                      <span style={s.status(r.status)} title={r.error ?? undefined}>
                        {t(`status.${r.status}`)}
                      </span>
                    </td>
                    <td style={{ ...s.td, ...s.truncate }} title={r.model}>
                      {r.model}
                    </td>
                    <td style={s.td}>{t("evalsTab.runs.version", { version: r.agent_version })}</td>
                    <td style={s.td}>{t("evalsTab.runs.version", { version: r.dataset_version })}</td>
                    <td style={s.num}>{formatMetric(r.metrics?.recall)}</td>
                    <td style={s.num}>{formatMetric(r.metrics?.precision)}</td>
                    <td style={s.num}>{formatMetric(r.metrics?.grounding_pass_rate)}</td>
                    <td style={s.num}>{passed(r)}</td>
                    <td style={s.num}>{formatCost(r.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
