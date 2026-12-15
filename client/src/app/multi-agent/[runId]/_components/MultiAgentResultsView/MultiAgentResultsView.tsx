/* /multi-agent/[runId] — results of one multi-agent run (SPEC-04 AC-19…AC-24, AC-28…AC-32):
   a header (PR, agent count, "parallel", longest duration, total cost), a Columns / Tabs
   switch (local state, Columns by default), the "Where agents disagree" section, and the
   shared RunTraceDrawer for "View trace". The read is polled every 2 s while any agent is
   running (useMultiAgentRun); a failed refresh keeps the last data. */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, EmptyState } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import RunTraceDrawer from "@/components/run-trace-drawer";
import { formatCost } from "@/components/run-cost-badge";
import { ApiError } from "@/lib/api";
import { useMultiAgentRun } from "@/lib/hooks/multi-agent";
import { formatSeconds, headerTotals } from "@/lib/multi-agent";
import { AgentColumns } from "../AgentColumns";
import { AgentTabs } from "../AgentTabs";
import { DisagreementSection } from "../DisagreementSection";
import { VIEW_MODES, type ViewMode } from "./constants";
import { s } from "./styles";

export function MultiAgentResultsView({ runId }: { runId: string }) {
  const t = useTranslations("runs.multiAgent");
  const { data: run, error } = useMultiAgentRun(runId);
  const [mode, setMode] = React.useState<ViewMode>("columns");
  const [traceRunId, setTraceRunId] = React.useState<string | null>(null);

  const crumb = [{ label: t("configure.crumb"), href: "/multi-agent" }, { label: t("results.crumb") }];
  const traced = run?.agents.find((a) => a.run_id === traceRunId);

  if (!run) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <AppShell crumb={crumb}>
        <div style={s.page}>
          {notFound ? (
            <EmptyState
              icon="Search"
              title={t("results.notFound.title")}
              body={
                <>
                  <span>{t("results.notFound.body")}</span>{" "}
                  <Link href="/multi-agent" style={s.link}>
                    {t("results.notFound.cta")}
                  </Link>
                </>
              }
            />
          ) : error ? (
            <div role="alert" style={s.error}>
              {t("results.loadError", { message: error.message })}
            </div>
          ) : (
            <div style={s.muted}>{t("results.loading")}</div>
          )}
        </div>
      </AppShell>
    );
  }

  const totals = headerTotals(run.agents);

  return (
    <AppShell crumb={crumb}>
      <div style={s.page}>
        <header style={s.header}>
          <div>
            <h1 style={s.h1}>{t("results.title", { number: run.pr_number, title: run.pr_title })}</h1>
            <p style={s.meta}>
              {t("results.meta", {
                count: run.agents.length,
                duration: totals.longestMs != null ? formatSeconds(totals.longestMs) : "—",
                cost: formatCost(totals.totalCost),
              })}
            </p>
          </div>
          <div role="group" aria-label={t("results.view.label")} style={s.switch}>
            {VIEW_MODES.map((m) => (
              <Button
                key={m}
                kind="tertiary"
                size="sm"
                active={mode === m}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
              >
                {t(`results.view.${m}`)}
              </Button>
            ))}
          </div>
        </header>

        {mode === "columns" ? (
          <AgentColumns agents={run.agents} groups={run.groups} onViewTrace={setTraceRunId} />
        ) : (
          <AgentTabs run={run} onViewTrace={setTraceRunId} />
        )}

        <DisagreementSection groups={run.groups} agents={run.agents} />
      </div>

      {traced && (
        <RunTraceDrawer
          key={traced.run_id}
          runId={traced.run_id}
          agentName={traced.agent_name ?? t("results.unknownAgent")}
          prNumber={run.pr_number}
          findings={traced.findings}
          running={traced.status === "running"}
          onClose={() => setTraceRunId(null)}
        />
      )}
    </AppShell>
  );
}
