/* /multi-agent — Multi-Agent Review → Configure Run (SPEC-04 AC-4…AC-10): pick a pull
   request of the active repository and the agents to run, see the estimated time (the
   slowest checked agent) and cost (the sum), and start one multi-agent run, which opens its
   results page. Enabled agents start checked; a disabled agent can still be checked (EC-8). */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, EmptyState, SelectInput } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { formatCost } from "@/components/run-cost-badge";
import { useActiveRepo } from "@/lib/repo-context";
import { usePulls } from "@/lib/hooks/core";
import { useAgents } from "@/lib/hooks/agents";
import { useRunReview } from "@/lib/hooks/reviews";
import { useRunEstimates } from "@/lib/hooks/multi-agent";
import { estimateTotals, formatSeconds } from "@/lib/multi-agent";
import { AgentCard } from "../AgentCard";
import { s } from "./styles";

export function ConfigureRunView() {
  const t = useTranslations("runs");
  const router = useRouter();
  const { activeRepo } = useActiveRepo();
  const { data: pulls } = usePulls(activeRepo?.id);
  const { data: agents } = useAgents();
  const { data: estimates } = useRunEstimates();
  const run = useRunReview();
  const [prId, setPrId] = React.useState("");
  /** The user's picks; null until the first change, meaning "the enabled agents" (AC-5). */
  const [picked, setPicked] = React.useState<string[] | null>(null);

  const all = agents ?? [];
  const checked = picked ?? all.filter((a) => a.enabled).map((a) => a.id);
  const checkedIds = all.filter((a) => checked.includes(a.id)).map((a) => a.id);
  const totals = estimateTotals(checkedIds, estimates);
  const noEstimate = t("multiAgent.configure.noEstimate");

  const prOptions = [
    { value: "", label: t("multiAgent.configure.selectPr") },
    ...(pulls ?? [])
      .filter((p) => !!p.id)
      .map((p) => ({ value: p.id!, label: t("multiAgent.configure.prItem", { number: p.number, title: p.title }) })),
  ];

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const base = (prev ?? checked).filter((x) => x !== id);
      return on ? [...base, id] : base;
    });

  const start = async () => {
    if (!prId || checkedIds.length === 0) return;
    try {
      const res = await run.mutateAsync({ prId, agentIds: checkedIds });
      if (res.multi_agent_run_id) router.push(`/multi-agent/${res.multi_agent_run_id}`);
    } catch {
      // The global mutation error toast reports it (e.g. 429 rate limit, EC-9).
    }
  };

  const noAgents = agents !== undefined && all.length === 0;

  return (
    <AppShell crumb={[{ label: t("multiAgent.configure.crumb") }, { label: t("multiAgent.configure.crumbConfigure") }]}>
      <div style={s.page}>
        <header>
          <h1 style={s.h1}>{t("multiAgent.configure.title")}</h1>
          <p style={s.subtitle}>{t("multiAgent.configure.subtitle")}</p>
        </header>

        <label style={s.field}>
          <span style={s.fieldLabel}>{t("multiAgent.configure.pullRequest")}</span>
          <SelectInput value={prId} onChange={setPrId} options={prOptions} mono={false} />
        </label>

        <section style={s.section}>
          <div style={s.sectionHead}>
            <h2 style={s.sectionTitle}>{t("multiAgent.configure.agents")}</h2>
            {prId && all.length > 0 && (
              <Button kind="ghost" size="sm" onClick={() => setPicked(all.map((a) => a.id))}>
                {t("multiAgent.configure.selectAll")}
              </Button>
            )}
          </div>
          {noAgents ? (
            <EmptyState
              icon="Cpu"
              title={t("page.noAgents.title")}
              body={
                <>
                  <span>{t("page.noAgents.body")}</span>{" "}
                  <Link href="/agents" style={s.emptyLink}>
                    {t("page.noAgents.cta")}
                  </Link>
                </>
              }
            />
          ) : !prId ? (
            <div style={s.placeholder}>{t("multiAgent.configure.pickPrFirst")}</div>
          ) : (
            <div style={s.grid}>
              {all.map((a) => (
                <AgentCard
                  key={a.id}
                  agent={a}
                  estimate={estimates?.find((e) => e.agent_id === a.id)}
                  checked={checked.includes(a.id)}
                  onChange={(on) => toggle(a.id, on)}
                />
              ))}
            </div>
          )}
        </section>

        <div style={s.footer}>
          {prId && checkedIds.length > 0 && (
            <div style={s.totals}>
              <span style={s.totalsValue}>
                {t("multiAgent.configure.totals", {
                  duration: totals.durationMs != null ? formatSeconds(totals.durationMs) : noEstimate,
                  cost: totals.costUsd != null ? formatCost(totals.costUsd) : noEstimate,
                })}
              </span>
              {totals.partial && <span style={s.partial}>{t("multiAgent.configure.partial")}</span>}
            </div>
          )}
          <Button
            kind="primary"
            icon="Play"
            loading={run.isPending}
            disabled={!prId || checkedIds.length === 0}
            onClick={start}
          >
            {t("multiAgent.configure.run", { count: checkedIds.length })}
          </Button>
        </div>
      </div>
    </AppShell>
  );
}
