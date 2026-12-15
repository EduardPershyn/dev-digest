/* /ci-runs — CI Runs (SPEC-04 AC-26, AC-32): every CI run of the workspace,
   newest first, with status as text and a link to the GitHub Actions run. Each
   load asks GitHub for new runs; Refresh asks again. When GitHub can't be read,
   the stored runs are shown under a banner with the reason. With no run yet, the
   empty state points to Add to CI on the agents page (G-8). */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, EmptyState } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { CiRunsTable } from "@/components/ci-runs-table";
import { useCiRuns } from "@/lib/hooks/ci";
import { s } from "./styles";

export function CiRunsView() {
  const t = useTranslations("ci");
  const { data, isPending, isFetching, error, refetch } = useCiRuns();

  return (
    <AppShell crumb={[{ label: t("page.crumb") }]}>
      <div style={s.page}>
        <div style={s.header}>
          <div style={s.headerText}>
            <h1 style={s.h1}>{t("runs.title")}</h1>
            <p style={s.subtitle}>{t("runs.subtitle")}</p>
          </div>
          <Button kind="secondary" size="sm" icon="RefreshCw" loading={isFetching} onClick={() => refetch()}>
            {isFetching ? t("runs.refreshing") : t("runs.refresh")}
          </Button>
        </div>

        {data?.degraded && (
          <div role="status" style={s.banner}>
            {t("runs.degraded", { reason: data.degraded })}
          </div>
        )}
        {isPending && <div style={s.muted}>{t("runs.loading")}</div>}
        {error && (
          <div role="alert" style={s.error}>
            {t("runs.loadError", { message: error.message })}
          </div>
        )}

        {data && data.runs.length === 0 && (
          <div style={s.card}>
            <EmptyState
              icon="Workflow"
              title={t("runs.emptyTitle")}
              body={
                <span style={s.emptyBody}>
                  {t("runs.emptyBody")} {t("runs.emptyHint")}{" "}
                  <Link href="/agents" style={s.link}>
                    {t("runs.emptyCta")}
                  </Link>
                </span>
              }
            />
          </div>
        )}
        {data && data.runs.length > 0 && <CiRunsTable runs={data.runs} />}
      </div>
    </AppShell>
  );
}
