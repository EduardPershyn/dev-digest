/* RunCompare — two eval runs side by side (SPEC-03 AC-28): model, agent version,
   dataset version, cost and each metric with its change from the older to the
   newer run; a notice when the dataset versions differ (EC-17). No per-case
   flip list (G-6). */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { EvalRun } from "@devdigest/shared";
import { formatCountDelta, formatMetric, formatPointDelta, metricDelta, orderPair } from "@/lib/evals";
import { formatCost } from "@/components/run-cost-badge";
import { s } from "./styles";

type Row = { key: string; label: string; older: string; newer: string; change: string };

const RATIOS = [
  ["recall", "recall"],
  ["precision", "precision"],
  ["grounding", "grounding_pass_rate"],
] as const;

export function RunCompare({ runs, onClose }: { runs: [EvalRun, EvalRun]; onClose: () => void }) {
  const t = useTranslations("eval.evalsTab.compare");
  const format = useFormatter();
  const { older, newer } = orderPair(runs[0], runs[1]);
  const om = older.metrics;
  const nm = newer.metrics;
  const passed = (r: EvalRun) => (r.metrics ? `${r.metrics.cases_passed}/${r.metrics.cases_total}` : "—");

  const rows: Row[] = [
    { key: "model", label: t("rows.model"), older: older.model, newer: newer.model, change: "" },
    { key: "agentVersion", label: t("rows.agentVersion"), older: `v${older.agent_version}`, newer: `v${newer.agent_version}`, change: "" },
    { key: "datasetVersion", label: t("rows.datasetVersion"), older: `v${older.dataset_version}`, newer: `v${newer.dataset_version}`, change: "" },
    { key: "cost", label: t("rows.cost"), older: formatCost(older.cost_usd), newer: formatCost(newer.cost_usd), change: "" },
    ...RATIOS.map(([key, field]) => {
      const a = om?.[field] ?? null;
      const b = nm?.[field] ?? null;
      return { key, label: t(`rows.${key}`), older: formatMetric(a), newer: formatMetric(b), change: formatPointDelta(metricDelta(a, b)) };
    }),
    {
      key: "invalidCitations",
      label: t("rows.invalidCitations"),
      older: om ? String(om.invalid_citations) : "—",
      newer: nm ? String(nm.invalid_citations) : "—",
      change: om && nm ? formatCountDelta(om.invalid_citations, nm.invalid_citations) : "—",
    },
    {
      key: "passed",
      label: t("rows.passed"),
      older: passed(older),
      newer: passed(newer),
      change: om && nm ? formatCountDelta(om.cases_passed, nm.cases_passed) : "—",
    },
  ];

  return (
    <section style={s.wrap} aria-label={t("title")}>
      <div style={s.header}>
        <h4 style={s.h4}>{t("title")}</h4>
        <span style={s.spacer} />
        <Button kind="ghost" size="sm" icon="X" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      {older.dataset_version !== newer.dataset_version && (
        <div role="note" style={s.notice}>
          {t("datasetsDiffer", { older: older.dataset_version, newer: newer.dataset_version })}
        </div>
      )}
      <table style={s.table}>
        <thead>
          <tr>
            <th style={s.th}>{t("metric")}</th>
            <th style={s.th} title={older.created_at}>
              {t("older", { when: format.relativeTime(new Date(older.created_at)) })}
            </th>
            <th style={s.th} title={newer.created_at}>
              {t("newer", { when: format.relativeTime(new Date(newer.created_at)) })}
            </th>
            <th style={s.th}>{t("change")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" style={s.rowHead}>
                {r.label}
              </th>
              <td style={s.td}>{r.older}</td>
              <td style={s.td}>{r.newer}</td>
              <td style={{ ...s.td, ...s.change }}>{r.change}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
