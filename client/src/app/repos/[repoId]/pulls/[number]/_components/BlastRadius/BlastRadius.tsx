/* BlastRadius — M4 (specs/M4-blast-radius.md). What else in the repository depends on the symbols
   this PR changes: counts, then one collapsible group per symbol with its callers, endpoints and
   crons. An incomplete index is a separate status with its reason. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Icon, MonoLink, SectionLabel, Skeleton, type IconName } from "@devdigest/ui";
import type { BlastCaller, BlastRadiusResponse, DownstreamImpact } from "@devdigest/shared";
import { useBlastRadius, useBlastResync } from "@/lib/hooks/blast";
import { INITIAL_OPEN_GROUPS } from "./constants";
import {
  blastState,
  blastTotals,
  callerHref,
  showsStats,
  symbolsWithoutCallers,
  type BlastTotals,
} from "./helpers";
import { s } from "./styles";

interface BlastRadiusProps {
  prId: string;
  repoId: string;
  /** "owner/repo"; null until the repo is loaded (callers are then plain text). */
  repoFullName: string | null;
  defaultBranch: string | null;
}

export function BlastRadius({ prId, repoId, repoFullName, defaultBranch }: BlastRadiusProps) {
  const t = useTranslations("blast");
  const { data, isLoading, isFetching, error, refetch } = useBlastRadius(prId);

  return (
    <section aria-label={t("title")}>
      <SectionLabel icon="Workflow">{t("title")}</SectionLabel>
      <div style={s.card}>
        {data ? (
          <>
            {data.degraded && <DegradedNotice reason={data.reason} repoId={repoId} prId={prId} />}
            {showsStats(data) && <Stats totals={blastTotals(data)} />}
            <BlastBody
              map={data}
              hrefOf={(c) => callerHref(c, repoFullName, data.indexed_sha, defaultBranch)}
            />
          </>
        ) : isLoading ? (
          <div aria-label={t("loading")}>
            <Skeleton height={16} width={420} />
          </div>
        ) : (
          <div style={s.errorRow}>
            <span role="alert" style={s.error}>
              {t("loadFailed", { error: error?.message || t("unknownError") })}
            </span>
            <Button size="sm" icon="RefreshCw" loading={isFetching} onClick={() => refetch()}>
              {t("retry")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function DegradedNotice({
  reason,
  repoId,
  prId,
}: {
  reason: BlastRadiusResponse["reason"];
  repoId: string;
  prId: string;
}) {
  const t = useTranslations("blast");
  const resync = useBlastResync(repoId, prId);
  return (
    <>
      <div style={s.notice}>
        <Icon.AlertTriangle size={14} style={s.noticeIcon} />
        <div role="status" style={s.noticeText}>
          <span style={s.noticeTitle}>{t("degraded.title")}</span>
          <span>{t(`degraded.reason.${reason ?? "unknown"}`)}</span>
        </div>
        {/* With indexing switched off a resync cannot help. */}
        {reason !== "flag_off" && (
          <div style={s.noticeAction}>
            <Button size="sm" icon="RefreshCw" loading={resync.isPending} onClick={() => resync.mutate()}>
              {resync.isPending ? t("resync.pending") : t("resync.button")}
            </Button>
          </div>
        )}
      </div>
      {resync.data?.updated === false && (
        <div role="status" style={s.muted}>
          {t("resync.timeout")}
        </div>
      )}
      {resync.isError && (
        <div role="alert" style={s.error}>
          {t("resync.failed", { error: resync.error.message || t("unknownError") })}
        </div>
      )}
    </>
  );
}

const STATS: ReadonlyArray<{ key: keyof BlastTotals; icon: IconName }> = [
  { key: "symbols", icon: "Code" },
  { key: "callers", icon: "CornerDownRight" },
  { key: "endpoints", icon: "Globe" },
  { key: "crons", icon: "Clock" },
];

function Stats({ totals }: { totals: BlastTotals }) {
  const t = useTranslations("blast");
  return (
    <div style={s.stats}>
      {STATS.map(({ key, icon }) => {
        const I = Icon[icon];
        return (
          <span key={key} style={s.stat}>
            <I size={14} style={s.statIcon} />
            <span>{t(`stat.${key}`, { count: totals[key] })}</span>
          </span>
        );
      })}
    </div>
  );
}

type HrefOf = (caller: BlastCaller) => string | undefined;

function BlastBody({ map, hrefOf }: { map: BlastRadiusResponse; hrefOf: HrefOf }) {
  const t = useTranslations("blast");
  const state = blastState(map);
  if (state === "noFiles") return <div style={s.muted}>{t("noFiles")}</div>;
  if (state === "noSymbols") return <div style={s.muted}>{t("noSymbols")}</div>;
  if (state === "noDownstream") {
    const key = map.degraded ? "noDownstreamDegraded" : "noDownstream";
    return <div style={s.muted}>{t(key, { count: map.changed_symbols.length })}</div>;
  }
  const uncalled = symbolsWithoutCallers(map);
  return (
    <>
      <div style={s.groups}>
        {map.downstream.map((d, i) => (
          <SymbolGroup
            key={d.symbol}
            impact={d}
            initiallyOpen={i < INITIAL_OPEN_GROUPS}
            hrefOf={hrefOf}
          />
        ))}
      </div>
      {uncalled > 0 && (
        <div style={s.meta}>
          {t(map.degraded ? "withoutCallersDegraded" : "withoutCallers", { count: uncalled })}
        </div>
      )}
    </>
  );
}

function SymbolGroup({
  impact,
  initiallyOpen,
  hrefOf,
}: {
  impact: DownstreamImpact;
  initiallyOpen: boolean;
  hrefOf: HrefOf;
}) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState(initiallyOpen);
  const bodyId = React.useId();
  return (
    <div style={s.group}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => setOpen(!open)}
        style={s.groupHead}
      >
        <Icon.ChevronDown size={14} style={s.chevron(open)} />
        <span className="mono" style={s.symbol}>
          {impact.symbol}
        </span>{" "}
        <span style={s.meta}>{t("callerCount", { count: impact.callers.length })}</span>
      </button>
      {open && (
        <div id={bodyId} style={s.groupBody}>
          <ul style={s.callers}>
            {impact.callers.map((c) => (
              <li key={`${c.file}:${c.line}:${c.name}`} style={s.caller}>
                <CallerLocation caller={c} href={hrefOf(c)} />
                <span className="mono" style={s.meta}>
                  {c.name}
                </span>
              </li>
            ))}
          </ul>
          <Chips label={t("endpoints")} icon="Globe" items={impact.endpoints_affected} />
          <Chips label={t("crons")} icon="Clock" items={impact.crons_affected} />
        </div>
      )}
    </div>
  );
}

function CallerLocation({ caller, href }: { caller: BlastCaller; href: string | undefined }) {
  const location = `${caller.file}:${caller.line}`;
  if (href) return <MonoLink href={href}>{location}</MonoLink>;
  return (
    <span className="mono" style={s.callerText}>
      {location}
    </span>
  );
}

function Chips({ label, icon, items }: { label: string; icon: IconName; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label={label} style={s.chips}>
      <span style={s.meta}>{label}</span>
      {items.map((it) => (
        <Badge key={it} mono icon={icon}>
          {it}
        </Badge>
      ))}
    </div>
  );
}
