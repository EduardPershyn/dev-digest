/* CiTab — the agent's CI (SPEC-04): how many repositories it is active in, one
   row per installation with its latest run as text and age (AC-22), Add to CI /
   Add repository / Update CI config to open the Export Wizard (AC-1, AC-25), the
   Fail CI on setting (AC-24), its CI run history (AC-23) and a banner when GitHub
   could not be read (AC-32). */
"use client";

import React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { AutoTriggerStatus, Button, EmptyState, SelectInput, Skeleton } from "@devdigest/ui";
import type { Agent, CiFailOn, CiInstallationSummary } from "@devdigest/shared";
import { useAgentCi } from "@/lib/hooks/ci";
import { useRepos } from "@/lib/hooks/core";
import { useUpdateAgent } from "@/lib/hooks/agents";
import { statusLabelKey } from "@/lib/ci";
import { CiRunsTable } from "@/components/ci-runs-table";
import { ExportWizard } from "../ExportWizard";
import { s } from "./styles";

const FAIL_ON: readonly CiFailOn[] = ["never", "critical", "warning", "any"];

export function CiTab({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const ci = useAgentCi(agent.id);
  const repos = useRepos();
  /** Open wizard and the repository it starts on; undefined = closed. */
  const [wizardRepo, setWizardRepo] = React.useState<string | null | undefined>(undefined);
  const openWizard = (repoId: string | null = null) => setWizardRepo(repoId);

  const repoIdOf = (fullName: string) => repos.data?.find((r) => r.full_name === fullName)?.id ?? null;

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <div style={s.headerText}>
          <h2 style={s.h2}>{t("ciTab.heading")}</h2>
          <span style={s.sub}>{t("ciTab.subtitle")}</span>
        </div>
        <Button kind="secondary" size="sm" icon="RefreshCw" loading={ci.isFetching} onClick={() => ci.refetch()}>
          {ci.isFetching ? t("runs.refreshing") : t("runs.refresh")}
        </Button>
      </div>

      {ci.data?.degraded && (
        <div role="status" style={s.banner}>
          {t("runs.degraded", { reason: ci.data.degraded })}
        </div>
      )}

      {ci.isPending ? (
        <Skeleton height={120} />
      ) : ci.isError ? (
        <div role="alert" style={s.error}>
          {t("ciTab.loadError", { message: ci.error.message })}
        </div>
      ) : ci.data.installations.length === 0 ? (
        <div style={s.card}>
          <EmptyState icon="Workflow" title={t("ciTab.emptyTitle")} body={t("ciTab.emptyBody")} cta={t("ciTab.addToCi")} onCta={() => openWizard()} />
        </div>
      ) : (
        <section style={s.card}>
          <div style={s.cardHead}>
            <span style={s.active}>{t("ciTab.activeIn", { count: ci.data.active_repos })}</span>
            <Button kind="primary" size="sm" icon="Plus" onClick={() => openWizard()}>
              {t("ciTab.addToCi")}
            </Button>
          </div>
          <ul aria-label={t("ciTab.installationsTitle")} style={s.list}>
            {ci.data.installations.map((inst) => (
              <InstallationRow key={inst.id} inst={inst} onUpdate={() => openWizard(repoIdOf(inst.repo))} />
            ))}
          </ul>
          <button type="button" onClick={() => openWizard()} style={s.addRow}>
            + {t("ciTab.addRepository")}
          </button>
        </section>
      )}

      <FailOnSetting agent={agent} />

      {ci.data && ci.data.runs.length > 0 && (
        <section style={s.section}>
          <h3 style={s.h3}>{t("ciTab.historyTitle")}</h3>
          <CiRunsTable runs={ci.data.runs} />
        </section>
      )}

      {wizardRepo !== undefined && (
        <ExportWizard agent={agent} initialRepoId={wizardRepo} onClose={() => setWizardRepo(undefined)} />
      )}
    </div>
  );
}

function InstallationRow({ inst, onUpdate }: { inst: CiInstallationSummary; onUpdate: () => void }) {
  const t = useTranslations("ci");
  const format = useFormatter();
  const latest = inst.latest_run;
  return (
    <li style={s.row}>
      <div style={s.rowMain}>
        <span className="mono" style={s.repo}>
          {inst.repo}
        </span>
        <span style={s.meta}>
          {t(`exportWizard.targets.${inst.target_type}`)} ·{" "}
          {latest
            ? t("ciTab.latestRun", {
                status: t(statusLabelKey(latest.status)),
                when: latest.ran_at ? format.relativeTime(new Date(latest.ran_at)) : "—",
              })
            : t("ciTab.noRunsYet")}
        </span>
        {inst.superseded && <span style={s.meta}>{t("ciTab.superseded")}</span>}
      </div>
      <AutoTriggerStatus on={!inst.superseded} detail={t("ciTab.onPullRequest")} />
      <Button kind="secondary" size="sm" icon="RefreshCw" onClick={onUpdate}>
        {t("ciTab.updateConfig")}
      </Button>
    </li>
  );
}

/** Fail CI on, saved to the agent; it reaches CI only on the next export (AC-24, EC-15). */
function FailOnSetting({ agent }: { agent: Agent }) {
  const t = useTranslations("ci.ciTab");
  const tAgents = useTranslations("agents.config");
  const update = useUpdateAgent();
  const [failOn, setFailOn] = React.useState<CiFailOn>(agent.ci_fail_on);
  const labelId = React.useId();

  const change = (v: string) => {
    const next = v as CiFailOn;
    setFailOn(next);
    update.mutate({ id: agent.id, patch: { ci_fail_on: next } });
  };

  return (
    <section style={s.section} aria-labelledby={labelId}>
      <h3 id={labelId} style={s.h3}>
        {t("failOnLabel")}
      </h3>
      <label style={s.failOn}>
        <span style={s.srOnly}>{t("failOnLabel")}</span>
        <SelectInput
          value={failOn}
          onChange={change}
          options={FAIL_ON.map((v) => ({ value: v, label: tAgents(`ciFailOnOptions.${v}`) }))}
          mono={false}
        />
      </label>
      <span style={s.note}>{t("failOnNote")}</span>
      {update.isSuccess && <span style={s.saved}>{t("failOnSaved")}</span>}
      {update.isError && (
        <span role="alert" style={s.errorText}>
          {t("failOnError", { message: update.error.message })}
        </span>
      )}
    </section>
  );
}
