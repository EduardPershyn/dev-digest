/* FindingCard — ported from findings.jsx (createElement → TSX).
   Severity icon+label, category, file:line, confidence, markdown rationale +
   suggestion, accept/dismiss actions. Accept/dismiss reflect persisted
   timestamps. M6: a judged finding of an agent's review offers "Turn into eval
   case", which opens EvalCaseDialog and returns focus to the button on close.
   SPEC-04: `learn` adds a disabled Learn button ("Available with Memory") for
   the multi-agent results page; it has no handler until the Memory feature. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import {
  Icon,
  SeverityBadge,
  CategoryTag,
  MonoLink,
  ConfidenceNum,
  Button,
  Markdown,
  Badge,
  type Severity,
  type Category,
} from "@devdigest/ui";
import type { FindingRecord, FindingActionKind } from "@devdigest/shared";
import { SEV_COLOR, SEV_COLOR_FALLBACK } from "./constants";
import { lineLabel } from "./helpers";
import { githubBlobUrl } from "@/lib/github-urls";
import { canTurnIntoCase } from "@/lib/evals";
import { EvalCaseDialog } from "@/components/eval-case-dialog";
import { s } from "./styles";

export function FindingCard({
  f,
  focused,
  defaultExpanded,
  onAction,
  pending,
  repoFullName,
  headSha,
  agentId,
  learn,
}: {
  f: FindingRecord;
  focused?: boolean;
  defaultExpanded?: boolean;
  onAction?: (action: FindingActionKind, reply?: string) => void;
  pending?: boolean;
  repoFullName?: string | null;
  headSha?: string | null;
  /** Agent of the review this finding belongs to; null for an agent-less review (AC-1). */
  agentId?: string | null;
  /** Show the disabled Learn button (SPEC-04 AC-23); off on the PR page. */
  learn?: boolean;
}) {
  const t = useTranslations("prReview");
  const [expanded, setExpanded] = React.useState(defaultExpanded ?? false);
  const sevColor = SEV_COLOR[f.severity] ?? SEV_COLOR_FALLBACK;
  const fileHref =
    repoFullName && headSha
      ? githubBlobUrl(repoFullName, headSha, f.file, f.start_line, f.end_line)
      : undefined;
  const accepted = !!f.accepted_at;
  const dismissed = !!f.dismissed_at;
  const muted = accepted || dismissed;
  const [evalOpen, setEvalOpen] = React.useState(false);
  const evalBtnWrap = React.useRef<HTMLSpanElement>(null);
  const closeEval = React.useCallback(() => {
    setEvalOpen(false);
    // NFR-6: focus goes back to the button that opened the dialog.
    evalBtnWrap.current?.querySelector("button")?.focus();
  }, []);

  return (
    <div data-finding-id={f.id} style={s.card(!!focused, sevColor, muted)}>
      <div onClick={() => setExpanded((e) => !e)} style={s.header}>
        <div style={s.badgeWrap}>
          <SeverityBadge severity={f.severity as Severity} compact />
        </div>
        <div style={s.headerMain}>
          <div style={s.titleRow}>
            <span style={s.title(muted, dismissed)}>{f.title}</span>
            <CategoryTag category={f.category as Category} />
            {/* M3 — the one finding that collects every out-of-scope CRITICAL. */}
            {f.kind === "scope_notice" && (
              <Badge color="var(--warn)" bg="var(--warn-bg)" icon="Target">
                {t("finding.outsideScope")}
              </Badge>
            )}
            {accepted && <span style={s.acceptedTag}>{t("finding.accepted")}</span>}
            {dismissed && <span style={s.dismissedTag}>{t("finding.dismissed")}</span>}
          </div>
          <div style={s.metaRow}>
            <MonoLink href={fileHref}>
              {f.file}:{lineLabel(f)}
            </MonoLink>
            <ConfidenceNum value={f.confidence} />
          </div>
        </div>
        <Icon.ChevronDown size={16} style={s.chevron(expanded)} />
      </div>

      {expanded && (
        <div style={s.body}>
          <div style={s.prose}>
            <Markdown>{f.rationale}</Markdown>
          </div>
          {f.suggestion && (
            <div style={s.suggestionWrap}>
              <div style={s.suggestionLabel}>{t("finding.suggestedFix")}</div>
              <div style={s.prose}>
                <Markdown>{f.suggestion}</Markdown>
              </div>
            </div>
          )}

          <div style={s.actions}>
            <Button
              kind="secondary"
              size="sm"
              icon="Check"
              disabled={pending}
              active={accepted}
              onClick={() => onAction?.("accept")}
            >
              {t("finding.accept")}
            </Button>
            <Button
              kind="ghost"
              size="sm"
              icon="X"
              disabled={pending}
              active={dismissed}
              onClick={() => onAction?.("dismiss")}
            >
              {t("finding.dismiss")}
            </Button>
            {learn && (
              <Button kind="ghost" size="sm" icon="Brain" disabled title={t("finding.learnTooltip")}>
                {t("finding.learn")}
              </Button>
            )}
            {agentId && canTurnIntoCase(f, agentId) && (
              <span ref={evalBtnWrap}>
                <Button kind="ghost" size="sm" icon="FlaskConical" onClick={() => setEvalOpen(true)}>
                  {t("finding.toEvalCase")}
                </Button>
              </span>
            )}
          </div>
        </div>
      )}
      {evalOpen && agentId && <EvalCaseDialog finding={f} agentId={agentId} onClose={closeEval} />}
    </div>
  );
}
