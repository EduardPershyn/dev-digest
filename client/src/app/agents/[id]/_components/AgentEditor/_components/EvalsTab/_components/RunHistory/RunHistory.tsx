/* RunHistory — the agent's eval runs (SPEC-03 AC-19, AC-27 … AC-29, NFR-1, NFR-6).
   "Run eval (N)" with N = runnable cases (disabled with the reason at 0, and while
   a run is active); history newest first with status as text (failure reason on
   hover, G-4), agent and dataset version as two columns (G-5), Grounding with the
   invalid-citation count (G-3); pick two runs → Compare. Polling while a run is
   queued/running lives in useEvalRuns. */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { EvalRun } from "@devdigest/shared";
import { useEvalCases, useEvalRuns, useStartEvalRun } from "@/lib/hooks/evals";
import { anyActive, formatMetric, newestFirst } from "@/lib/evals";
import { formatCost } from "@/components/run-cost-badge";
import { ApiError } from "@/lib/api";
import { RunCompare } from "../RunCompare";
import { s } from "./styles";

const COLUMNS = [
  "select",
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

export function RunHistory({ agentId }: { agentId: string }) {
  const t = useTranslations("eval");
  const format = useFormatter();
  const cases = useEvalCases(agentId);
  const runsQ = useEvalRuns(agentId);
  const start = useStartEvalRun();
  const [selected, setSelected] = React.useState<string[]>([]);
  const [comparing, setComparing] = React.useState(false);
  const reasonId = React.useId();

  const runs = runsQ.data ? newestFirst(runsQ.data) : [];
  const runnable = cases.data?.runnable_cases ?? 0;
  const active = anyActive(runs);
  const pair = runs.filter((r) => selected.includes(r.id));
  const canCompare = pair.length === 2;

  const toggle = (id: string) => {
    setComparing(false);
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  const grounding = (r: EvalRun) =>
    r.metrics
      ? `${formatMetric(r.metrics.grounding_pass_rate)} · ${t("evalsTab.runs.invalidCitations", { count: r.metrics.invalid_citations })}`
      : "—";
  const passed = (r: EvalRun) => {
    if (!r.metrics) return "—";
    const base = t("evalsTab.runs.passed", { passed: r.metrics.cases_passed, total: r.metrics.cases_total });
    return r.metrics.cases_errored > 0
      ? `${base} · ${t("evalsTab.runs.errored", { count: r.metrics.cases_errored })}`
      : base;
  };

  return (
    <section>
      <div style={s.header}>
        <h3 style={s.h3}>{t("evalsTab.runs.heading")}</h3>
        <span style={s.spacer} />
        <Button
          kind="secondary"
          size="sm"
          onClick={() => setComparing(true)}
          disabled={!canCompare}
          title={canCompare ? undefined : t("evalsTab.runs.compareHint")}
        >
          {t("evalsTab.runs.compare")}
        </Button>
        <Button
          kind="primary"
          size="sm"
          icon="Play"
          onClick={() => start.mutate(agentId)}
          disabled={runnable === 0 || active || start.isPending || cases.isPending}
          aria-describedby={runnable === 0 && cases.data ? reasonId : undefined}
        >
          {active || start.isPending ? t("dashboard.running") : t("dashboard.runEval", { count: runnable })}
        </Button>
      </div>
      {runnable === 0 && cases.data && (
        <div id={reasonId} style={s.muted}>
          {t("evalsTab.runs.noRunnable")}
        </div>
      )}
      {start.error && (
        <div role="alert" style={s.error}>
          {start.error instanceof ApiError ? start.error.message : String(start.error)}
        </div>
      )}
      {runsQ.error && (
        <div role="alert" style={s.error}>
          {runsQ.error instanceof ApiError ? runsQ.error.message : String(runsQ.error)}
        </div>
      )}

      {runsQ.isPending && <div style={s.muted}>{t("evalsTab.runs.loading")}</div>}
      {runsQ.data && runs.length === 0 && <div style={s.muted}>{t("evalsTab.runs.empty")}</div>}

      {runs.length > 0 && (
        <div style={s.scroll}>
          <table style={s.table}>
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c} style={s.th}>
                    {t(`evalsTab.runs.columns.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const when = format.relativeTime(new Date(r.created_at));
                const isSel = selected.includes(r.id);
                return (
                  <tr key={r.id}>
                    <td style={s.td}>
                      <input
                        type="checkbox"
                        checked={isSel}
                        disabled={!isSel && selected.length >= 2}
                        onChange={() => toggle(r.id)}
                        aria-label={t("evalsTab.runs.select", { when })}
                      />
                    </td>
                    <td style={s.td} title={r.created_at}>
                      {when}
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
                    <td style={s.num}>{grounding(r)}</td>
                    <td style={s.num}>{passed(r)}</td>
                    <td style={s.num}>{formatCost(r.cost_usd)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {comparing && canCompare && <RunCompare runs={[pair[0]!, pair[1]!]} onClose={() => setComparing(false)} />}
    </section>
  );
}
