/* AgentColumns — the results page's Columns mode (SPEC-04 AC-21, AC-22, AC-28): one column per
   agent run with its name, status (as text), score, duration, cost, findings (severity, title,
   file:line, "+N agents" chip) and "View trace". A failed or cancelled run shows its stored
   error. The row scrolls horizontally when the columns do not fit (EC-7). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, SeverityBadge } from "@devdigest/ui";
import type { FindingGroup, FindingRecord, MultiAgentRunAgent } from "@devdigest/shared";
import { formatCost } from "@/components/run-cost-badge";
import { formatSeconds, locationLabel, othersInGroup } from "@/lib/multi-agent";
import { GroupChip } from "../GroupChip";
import { s } from "./styles";

function FindingItem({
  f,
  groups,
  agents,
}: {
  f: FindingRecord;
  groups: FindingGroup[];
  agents: MultiAgentRunAgent[];
}) {
  const id = React.useId();
  return (
    <li aria-labelledby={id} style={s.finding}>
      <div style={s.findingHead}>
        <SeverityBadge severity={f.severity} />
        <GroupChip names={othersInGroup(f.id, groups, agents)} />
      </div>
      <span id={id} style={s.findingTitle}>
        {f.title}
      </span>
      <span className="mono" style={s.location}>
        {locationLabel(f)}
      </span>
    </li>
  );
}

function AgentColumn({
  agent,
  groups,
  agents,
  onViewTrace,
}: {
  agent: MultiAgentRunAgent;
  groups: FindingGroup[];
  agents: MultiAgentRunAgent[];
  onViewTrace: (runId: string) => void;
}) {
  const t = useTranslations("runs.multiAgent.results");
  const id = React.useId();
  const ended = agent.status === "failed" || agent.status === "cancelled";
  return (
    <section aria-labelledby={id} style={s.column}>
      <header style={s.head}>
        <h3 id={id} style={s.name}>
          {agent.agent_name ?? t("unknownAgent")}
        </h3>
        <span style={s.status(agent.status)}>{t(`status.${agent.status}`)}</span>
      </header>
      <div style={s.meta}>
        <span>{agent.score != null ? t("score", { score: agent.score }) : t("noScore")}</span>
        <span>{agent.duration_ms != null ? formatSeconds(agent.duration_ms) : "—"}</span>
        <span>{formatCost(agent.cost_usd)}</span>
      </div>
      {ended && agent.error && <p style={s.error}>{agent.error}</p>}
      {agent.findings.length > 0 ? (
        <ul style={s.findings}>
          {agent.findings.map((f) => (
            <FindingItem key={f.id} f={f} groups={groups} agents={agents} />
          ))}
        </ul>
      ) : (
        agent.status === "done" && <p style={s.noFindings}>{t("noFindings")}</p>
      )}
      <div style={s.footer}>
        <Button kind="ghost" size="sm" icon="Activity" onClick={() => onViewTrace(agent.run_id)}>
          {t("viewTrace")}
        </Button>
      </div>
    </section>
  );
}

export function AgentColumns({
  agents,
  groups,
  onViewTrace,
}: {
  agents: MultiAgentRunAgent[];
  groups: FindingGroup[];
  onViewTrace: (runId: string) => void;
}) {
  return (
    <div style={s.row}>
      {agents.map((a) => (
        <AgentColumn key={a.run_id} agent={a} groups={groups} agents={agents} onViewTrace={onViewTrace} />
      ))}
    </div>
  );
}
