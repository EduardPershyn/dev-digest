/* AgentTabs — the results page's Tabs + detail mode (SPEC-04 AC-22…AC-24, AC-28): a tab per
   agent with its score; the open tab shows the agent's summary, score, duration, cost and
   "View trace", then its findings as the shared FindingCard (confidence, suggested fix, Accept,
   Dismiss, Turn into eval case, a disabled Learn) with a "+N agents" chip above each grouped
   one. Actions use the existing finding routes; the refreshed run shows the new state. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Tabs } from "@devdigest/ui";
import type { MultiAgentRun } from "@devdigest/shared";
import { FindingCard } from "@/components/finding-card";
import { formatCost } from "@/components/run-cost-badge";
import { useFindingAction } from "@/lib/hooks/reviews";
import { formatSeconds, othersInGroup } from "@/lib/multi-agent";
import { GroupChip } from "../GroupChip";
import { s } from "./styles";

export function AgentTabs({
  run,
  onViewTrace,
}: {
  run: MultiAgentRun;
  onViewTrace: (runId: string) => void;
}) {
  const t = useTranslations("runs.multiAgent.results");
  const action = useFindingAction();
  const [selected, setSelected] = React.useState<string | null>(null);
  const agent = run.agents.find((a) => a.run_id === selected) ?? run.agents[0];
  if (!agent) return null;

  const tabs = run.agents.map((a) => ({
    key: a.run_id,
    label: a.agent_name ?? t("unknownAgent"),
    ...(a.score != null ? { count: a.score } : {}),
  }));
  const ended = agent.status === "failed" || agent.status === "cancelled";

  return (
    <div style={s.wrap}>
      <Tabs tabs={tabs} value={agent.run_id} onChange={setSelected} pad="0" />
      <div style={s.panel}>
        <div style={s.head}>
          <div style={s.headMain}>
            <span style={s.status}>{t(`status.${agent.status}`)}</span>
            <span>{agent.score != null ? t("score", { score: agent.score }) : t("noScore")}</span>
            <span>{agent.duration_ms != null ? formatSeconds(agent.duration_ms) : "—"}</span>
            <span>{formatCost(agent.cost_usd)}</span>
          </div>
          <Button kind="secondary" size="sm" icon="Activity" onClick={() => onViewTrace(agent.run_id)}>
            {t("viewTrace")}
          </Button>
        </div>
        {ended && agent.error && <p style={s.error}>{agent.error}</p>}
        {agent.status === "done" && (
          <div style={s.summary}>
            <div style={s.summaryLabel}>{t("summary")}</div>
            <p style={s.summaryText}>{agent.summary ?? t("noSummary")}</p>
          </div>
        )}
        {agent.findings.length > 0 ? (
          <div style={s.findings}>
            {agent.findings.map((f) => (
              <div key={f.id} style={s.findingWrap}>
                <div>
                  <GroupChip names={othersInGroup(f.id, run.groups, run.agents)} />
                </div>
                <FindingCard
                  f={f}
                  agentId={agent.agent_id}
                  learn
                  repoFullName={run.repo_full_name}
                  headSha={run.head_sha}
                  pending={action.isPending && action.variables?.findingId === f.id}
                  onAction={(kind, reply) => action.mutate({ findingId: f.id, action: kind, reply, prId: run.pr_id })}
                />
              </div>
            ))}
          </div>
        ) : (
          agent.status === "done" && <p style={s.noFindings}>{t("noFindings")}</p>
        )}
      </div>
    </div>
  );
}
