/* AgentCard — one agent on the Configure Run page (SPEC-04 AC-5, AC-8): a checkbox labelled
   with the agent's name, its description, and its time and cost estimates (the mean of its
   done runs with its current model), or "no estimate yet" for a missing value. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@devdigest/ui";
import type { Agent, RunEstimate } from "@devdigest/shared";
import { formatCost } from "@/components/run-cost-badge";
import { formatSeconds } from "@/lib/multi-agent";
import { s } from "./styles";

export function AgentCard({
  agent,
  estimate,
  checked,
  onChange,
}: {
  agent: Pick<Agent, "id" | "name" | "description" | "enabled">;
  /** Undefined while the estimates load or for an agent the read does not list. */
  estimate?: RunEstimate;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations("runs.multiAgent.configure");
  const duration = estimate?.duration_ms;
  const cost = estimate?.cost_usd;

  return (
    <div style={s.card(checked)}>
      <div style={s.head}>
        <Checkbox checked={checked} onChange={onChange} label={<span style={s.name}>{agent.name}</span>} />
        {!agent.enabled && <span style={s.disabled}>{t("disabled")}</span>}
      </div>
      {agent.description && <p style={s.description}>{agent.description}</p>}
      <dl style={s.estimates}>
        <div style={s.estimate}>
          <dt style={s.estimateLabel}>{t("time")}</dt>
          {duration != null ? (
            <dd style={s.estimateValue}>{t("estimatedTime", { value: formatSeconds(duration) })}</dd>
          ) : (
            <dd style={s.missing}>{t("noEstimate")}</dd>
          )}
        </div>
        <div style={s.estimate}>
          <dt style={s.estimateLabel}>{t("cost")}</dt>
          {cost != null ? (
            <dd style={s.estimateValue}>{formatCost(cost)}</dd>
          ) : (
            <dd style={s.missing}>{t("noEstimate")}</dd>
          )}
        </div>
      </dl>
    </div>
  );
}
