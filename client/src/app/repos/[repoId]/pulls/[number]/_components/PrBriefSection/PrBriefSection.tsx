/* PrBriefSection — M5 (specs/M5-pr-brief.md). The PR Brief on Overview: a Generate button
   while none is stored; else the summary, a notice of missing facts, Intent, Blast Radius,
   Risk areas, Review focus and a footer with the brief's own model, cost and tokens. The
   header holds Refresh and the stale badge (G-3). One model call per click, none per view. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrBrief } from "@devdigest/shared";
import { useGenerateBrief, usePrBrief } from "@/lib/hooks/brief";
import { usePrReviews } from "@/lib/hooks/reviews";
import { BlastRadius } from "../BlastRadius";
import { IntentCard } from "../IntentCard";
import { VerdictBanner } from "../VerdictBanner";
import { ReviewFocus } from "./_components/ReviewFocus";
import { RiskAreas } from "./_components/RiskAreas";
import { droppedCount, factNotices, formatCost, latestVerdict, type VerdictSummary } from "./helpers";
import { s } from "./styles";

interface PrBriefSectionProps {
  prId: string;
  repoId: string;
  repoFullName: string | null;
  defaultBranch: string | null;
  /** Open a file (and line) on Files changed. */
  onOpenFile: (path: string, line: number | null) => void;
}

export function PrBriefSection({ prId, repoId, repoFullName, defaultBranch, onOpenFile }: PrBriefSectionProps) {
  const t = useTranslations("brief");
  const { data, isLoading, isError, error, refetch, isFetching } = usePrBrief(prId);
  const generate = useGenerateBrief(prId);
  const { data: reviews } = usePrReviews(prId);
  const verdict = latestVerdict(reviews);
  const brief = data?.brief ?? null;
  const pending = generate.isPending;
  const showBody = brief != null && !isLoading && !pending && !isError;
  const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : t("unknownError"));

  const header = brief ? (
    <div style={s.headRight}>
      {data?.stale && (
        <Badge color="var(--warn)" bg="var(--warn-bg)" icon="Clock">
          {t("stale")}
        </Badge>
      )}
      <Button
        kind="ghost"
        size="sm"
        icon="RefreshCw"
        aria-label={t("refresh")}
        title={t("refresh")}
        loading={pending}
        disabled={pending}
        onClick={() => generate.mutate()}
      />
    </div>
  ) : null;

  const blast = (
    <BlastRadius prId={prId} repoId={repoId} repoFullName={repoFullName} defaultBranch={defaultBranch} />
  );

  return (
    <section aria-label={t("title")} style={s.section}>
      <SectionLabel icon="Sparkles" right={header}>
        {t("title")}
      </SectionLabel>

      {generate.isError && (
        <div role="alert" style={s.error}>
          <span>{t("error", { error: errorText(generate.error) })}</span>
          <Button size="sm" icon="RefreshCw" disabled={pending} onClick={() => generate.mutate()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {/* No brief yet: the Generate button stays, disabled while its POST runs (AC-1, AC-2). */}
      {!brief && !isLoading && !isError && (
        <div style={{ ...s.card, ...s.empty }}>
          <div style={s.emptyText}>
            <span style={s.emptyTitle}>{t("empty")}</span>
            <span style={s.muted}>{t("emptyHint")}</span>
          </div>
          <Button
            kind="primary"
            size="sm"
            icon="Sparkles"
            loading={pending}
            disabled={pending}
            onClick={() => generate.mutate()}
          >
            {t("generate")}
          </Button>
        </div>
      )}

      {isLoading || pending ? (
        <div style={s.card} aria-label={pending ? t("generating") : t("loading")} aria-busy>
          <Skeleton height={16} width={420} />
          <Skeleton height={14} width={360} />
          <Skeleton height={14} width={300} />
        </div>
      ) : isError ? (
        <div role="alert" style={s.error}>
          <span>{t("loadFailed", { error: errorText(error) })}</span>
          <Button size="sm" icon="RefreshCw" loading={isFetching} onClick={() => refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : showBody && brief ? (
        <BriefBody brief={brief} prId={prId} verdict={verdict} blast={blast} onOpenFile={onOpenFile} />
      ) : null}

      {/* Overview never loses the Blast Radius map: it sits inside the brief, or here. */}
      {!showBody && blast}
    </section>
  );
}

function BriefBody({
  brief,
  prId,
  verdict,
  blast,
  onOpenFile,
}: {
  brief: PrBrief;
  prId: string;
  verdict: VerdictSummary | null;
  blast: React.ReactNode;
  onOpenFile: PrBriefSectionProps["onOpenFile"];
}) {
  const t = useTranslations("brief");
  const notices = factNotices(brief.facts);
  const dropped = droppedCount(brief.facts);
  const shortened = brief.facts.shortened;
  const cost = formatCost(brief.usage.cost_usd);

  return (
    <>
      {verdict && <VerdictBanner {...verdict} />}
      <div style={s.card}>
        <section aria-label={t("block.summary")}>
          <div style={s.blockTitle}>{t("block.summary")}</div>
          <p style={s.summary}>{brief.summary}</p>
        </section>
        {(notices.length > 0 || shortened.length > 0 || dropped > 0) && (
          <div role="note" style={s.notice}>
            {notices.length > 0 && (
              <div>
                <div style={s.noticeTitle}>{t("notice.title")}</div>
                <ul style={s.noticeList}>
                  {notices.map((n) => (
                    <li key={n.source}>
                      {n.messageKey
                        ? t(n.messageKey, { count: n.missing.length, paths: n.missing.join(", ") })
                        : t(n.reason ? "notice.unknownReason" : "notice.noReason", {
                            source: t(`notice.source.${n.source}`),
                            status: t(`notice.status.${n.status}`),
                            reason: n.reason ?? "",
                          })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {shortened.length > 0 && (
              <div>
                <div style={s.noticeTitle}>{t("notice.shortened")}</div>
                <ul style={s.noticeList}>
                  {shortened.map((x) => (
                    <li key={x.source}>
                      {t("notice.shortenedItem", { source: t(`notice.shortenedSource.${x.source}`), detail: x.detail })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {dropped > 0 && <div>{t("notice.dropped", { count: dropped })}</div>}
          </div>
        )}
      </div>
      <IntentCard prId={prId} />
      {blast}
      <div style={s.card}>
        <RiskAreas risks={brief.risks.risks} onOpenFile={onOpenFile} />
        <ReviewFocus items={brief.review_focus} onOpenFile={onOpenFile} />
        <div style={s.footer}>
          {t("footer", {
            model: brief.model,
            cost: cost ?? t("noCost"),
            tokensIn: brief.usage.tokens_in,
            tokensOut: brief.usage.tokens_out,
          })}
        </div>
      </div>
    </>
  );
}
