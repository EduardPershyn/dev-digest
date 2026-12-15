/* RunReviewDropdown — the PR page's "Run Review" menu (SPEC-04): a "Pick agents to run"
   popover with one checkbox per workspace agent (enabled ones pre-checked, each with its time
   estimate). "Run multi-agent review (N)" sends one POST /pulls/:id/review with the checked
   agent ids, hands the run ids up (live status on the PR page) and opens the results page of
   the returned multi-agent run. A popover, not the kit's Dropdown: that one takes only items. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Checkbox, Icon } from "@devdigest/ui";
import { useAgents } from "@/lib/hooks/agents";
import { useRunReview } from "@/lib/hooks/reviews";
import { useRunEstimates } from "@/lib/hooks/multi-agent";
import { formatSeconds } from "@/lib/multi-agent";
import { s } from "./styles";

export function RunReviewDropdown({
  prId,
  size = "sm",
  kind = "primary",
  warnMerged = false,
  onRunStart,
  onRunsStarted,
  onRunSettled,
}: {
  prId: string;
  size?: "sm" | "md" | "lg";
  kind?: "primary" | "secondary";
  /** PR is already merged/closed — dim the trigger and warn, but still allow. */
  warnMerged?: boolean;
  /** Fired the moment a run is kicked off (before it completes). */
  onRunStart?: () => void;
  onRunsStarted?: (runIds: string[]) => void;
  /** Fired when the run request settles (success or error). */
  onRunSettled?: () => void;
}) {
  const t = useTranslations("prReview");
  const router = useRouter();
  const { data: agents } = useAgents();
  const { data: estimates } = useRunEstimates();
  const run = useRunReview();
  const [open, setOpen] = React.useState(false);
  /** The user's picks; null until the first change, meaning "the enabled agents" (AC-1). */
  const [picked, setPicked] = React.useState<string[] | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);

  const all = agents ?? [];
  const checked = picked ?? all.filter((a) => a.enabled).map((a) => a.id);
  // In the agents' own order, so the request does not depend on the click order.
  const checkedIds = all.filter((a) => checked.includes(a.id)).map((a) => a.id);

  // Close on an outside click or Escape while open.
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const base = (prev ?? checked).filter((x) => x !== id);
      return on ? [...base, id] : base;
    });

  const hintFor = (agentId: string, enabled: boolean) => {
    const ms = estimates?.find((e) => e.agent_id === agentId)?.duration_ms;
    const estimate = ms != null ? t("runReview.estimate", { seconds: formatSeconds(ms) }) : t("runReview.noEstimate");
    return enabled ? estimate : `${estimate} · ${t("runReview.disabled")}`;
  };

  const start = async () => {
    if (checkedIds.length === 0) return;
    setOpen(false);
    onRunStart?.();
    try {
      const res = await run.mutateAsync({ prId, agentIds: checkedIds });
      onRunsStarted?.(res.runs.map((r) => r.run_id));
      if (res.multi_agent_run_id) router.push(`/multi-agent/${res.multi_agent_run_id}`);
    } catch {
      // The global mutation error toast reports it (e.g. 429 rate limit, EC-9).
    } finally {
      onRunSettled?.();
    }
  };

  return (
    <div ref={ref} style={s.root}>
      <span title={warnMerged ? t("runReview.mergedTooltip") : undefined} style={warnMerged ? s.mergedTrigger : undefined}>
        <Button
          kind={kind}
          size={size}
          iconRight="ChevronDown"
          icon="Sparkles"
          loading={run.isPending}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {run.isPending ? t("runReview.running") : t("runReview.runReview")}
        </Button>
      </span>
      {open && (
        <div role="dialog" aria-label={t("runReview.pickAgents")} style={s.panel}>
          <div style={s.heading}>{t("runReview.pickAgents")}</div>
          {warnMerged && (
            // Merged/closed PRs can still be reviewed (informational only) — EC-18.
            <div style={s.merged}>
              <Icon.AlertTriangle size={13} style={s.mergedIcon} />
              <span>{t("runReview.mergedWarning")}</span>
            </div>
          )}
          {all.length === 0 ? (
            <Button kind="ghost" size="sm" icon="Plus" onClick={() => router.push("/agents")}>
              {t("runReview.noAgents")}
            </Button>
          ) : (
            <div style={s.list}>
              {all.map((a) => (
                <Checkbox
                  key={a.id}
                  checked={checked.includes(a.id)}
                  onChange={(on) => toggle(a.id, on)}
                  label={
                    <span style={s.agentLabel}>
                      <span style={s.agentName}>{a.name}</span>
                      <span style={s.hint}>{hintFor(a.id, a.enabled)}</span>
                    </span>
                  }
                />
              ))}
            </div>
          )}
          <div style={s.divider} />
          <div style={s.footer}>
            <Button kind="ghost" size="sm" onClick={() => setPicked([])}>
              {t("runReview.clear")}
            </Button>
            <Button kind="primary" size="sm" icon="Play" disabled={checkedIds.length === 0} onClick={start}>
              {t("runReview.runMulti", { count: checkedIds.length })}
            </Button>
          </div>
          <Button kind="ghost" size="sm" icon="Settings" onClick={() => router.push("/agents")}>
            {t("runReview.configureAgents")}
          </Button>
        </div>
      )}
    </div>
  );
}
