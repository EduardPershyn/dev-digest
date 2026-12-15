/* ExportWizard — Export to CI (SPEC-04): Target → Preview → Configure → Install
   in the kit Modal, labelled by its title, with focus kept inside and Escape to
   close (NFR-4). It owns the wizard's working state: the target repository, the
   triggers and publishing method, and the workflow text (generated, or edited by
   hand in Preview). Nothing is written until Install (EC-9). */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Button, ExportWizardSteps, Modal } from "@devdigest/ui";
import type { Agent, CiExport, CiTarget } from "@devdigest/shared";
import { useRepos } from "@/lib/hooks/core";
import { useCiPreview } from "@/lib/hooks/ci";
import { useActiveRepo } from "@/lib/repo-context";
import { workflowFile } from "@/lib/ci";
import { TargetStep } from "./_components/TargetStep";
import { PreviewStep } from "./_components/PreviewStep";
import { ConfigureStep, type CiConfig } from "./_components/ConfigureStep";
import { InstallStep } from "./_components/InstallStep";
import { DEFAULT_TRIGGERS, FOCUSABLE, MODAL_WIDTH, STEP, STEP_KEYS } from "./constants";
import { s } from "./styles";

export function ExportWizard({
  agent,
  initialRepoId,
  onClose,
}: {
  agent: Agent;
  /** Repository to preselect (Update CI config, AC-25); else the active one (AC-3). */
  initialRepoId?: string | null;
  onClose: () => void;
}) {
  const t = useTranslations("ci.exportWizard");
  const repos = useRepos();
  const { repoId: activeRepoId } = useActiveRepo();
  const preview = useCiPreview();

  const [step, setStep] = React.useState<number>(STEP.target);
  const [target, setTarget] = React.useState<CiTarget>("gha");
  const [pickedRepo, setPickedRepo] = React.useState<string | null>(null);
  const [config, setConfig] = React.useState<CiConfig>({ triggers: [...DEFAULT_TRIGGERS], postAs: "github_review" });
  /** The last previewed bundle: the files and the hash the install is checked against. */
  const [bundle, setBundle] = React.useState<CiExport | null>(null);
  /** Hand-edited workflow text; null = use the generated one. */
  const [draft, setDraft] = React.useState<string | null>(null);
  /** The rule an installed workflow broke (AC-13), shown on Preview until the next edit. */
  const [rejection, setRejection] = React.useState<{ rule: string; message: string } | null>(null);
  /** The preview was regenerated because the agent changed before Install (409 `preview_stale`). */
  const [refreshed, setRefreshed] = React.useState(false);

  const repoList = repos.data ?? [];
  const repoId =
    [pickedRepo, initialRepoId, activeRepoId].find((id) => id && repoList.some((r) => r.id === id)) ??
    repoList[0]?.id ??
    null;
  const generated = workflowFile(bundle?.files)?.contents ?? "";
  const workflow = draft ?? generated;
  const edited = draft !== null && draft !== generated;
  const repo = repoList.find((r) => r.id === repoId) ?? null;

  const editWorkflow = (text: string) => {
    setDraft(text);
    setRejection(null);
  };
  const rejected = (r: { rule: string; message: string }) => {
    setRejection(r);
    setStep(STEP.preview);
  };

  /** Install found the preview stale: back to Preview with a fresh bundle; a hand edit is kept. */
  const stale = () => {
    setRefreshed(true);
    setStep(STEP.preview);
    runPreview(config);
  };

  const runPreview = (next: CiConfig, repo = repoId) => {
    if (!repo || next.triggers.length === 0) return;
    preview.mutate(
      { agentId: agent.id, input: { repo_id: repo, target, triggers: next.triggers, post_as: next.postAs } },
      { onSuccess: setBundle, onError: () => setBundle(null) },
    );
  };

  const goToPreview = () => {
    setStep(STEP.preview);
    // The workflow does not depend on the repository, so a hand edit survives a repo change.
    if (!bundle || preview.variables?.input.repo_id !== repoId) runPreview(config);
  };

  /** A Configure change regenerates the workflow, asking first if it was edited by hand (AC-14). */
  const changeConfig = (next: CiConfig) => {
    const regenerates = next.triggers.length > 0;
    if (regenerates && edited && !window.confirm(t("confirmOverwrite"))) return;
    setConfig(next);
    if (regenerates) {
      setDraft(null);
      setRejection(null);
      runPreview(next);
    }
  };

  const canContinue =
    step === STEP.target
      ? !!repoId
      : step === STEP.preview
        ? !!bundle && !preview.isPending
        : step === STEP.configure
          ? config.triggers.length > 0 && !!bundle && !preview.isPending
          : false;
  const next = () => {
    setRefreshed(false);
    if (step === STEP.target) goToPreview();
    else setStep((n) => n + 1);
  };

  const { rootRef, titleId } = useDialogA11y(onClose, step);

  const footer = (
    <div style={s.footer}>
      {step > STEP.target && (
        <Button kind="secondary" size="sm" onClick={() => setStep((n) => n - 1)}>
          {t("back")}
        </Button>
      )}
      <span style={s.spacer} />
      {step < STEP.install && (
        <Button kind="primary" size="sm" onClick={next} disabled={!canContinue}>
          {t("continue")}
        </Button>
      )}
    </div>
  );

  return createPortal(
    <Modal
      width={MODAL_WIDTH}
      title={<span id={titleId}>{t("title")}</span>}
      subtitle={t("subtitle", { agentName: agent.name })}
      onClose={onClose}
      footer={footer}
    >
      <div ref={rootRef} style={s.body}>
        <div style={s.steps}>
          <ExportWizardSteps step={step} labels={STEP_KEYS.map((k) => t(`steps.${k}`))} />
        </div>
        {step === STEP.target && (
          <TargetStep
            target={target}
            onTarget={setTarget}
            repos={repoList}
            reposLoaded={repos.isSuccess}
            repoId={repoId}
            onRepo={setPickedRepo}
          />
        )}
        {step === STEP.preview && (
          <PreviewStep
            files={bundle?.files ?? []}
            loading={preview.isPending}
            error={preview.error?.message ?? null}
            rejection={rejection}
            refreshed={refreshed}
            warnings={bundle?.warnings ?? []}
            workflow={workflow}
            onWorkflow={editWorkflow}
          />
        )}
        {step === STEP.configure && (
          <ConfigureStep config={config} onChange={changeConfig} jobName={bundle?.job_name ?? ""} />
        )}
        {step === STEP.install && bundle && repo && (
          <InstallStep
            agentId={agent.id}
            repo={repo}
            request={{
              repo_id: repo.id,
              target,
              triggers: config.triggers,
              post_as: config.postAs,
              workflow,
              bundle_hash: bundle.bundle_hash,
            }}
            fileCount={bundle.files.length}
            warnings={bundle.warnings}
            onRejected={rejected}
            onStale={stale}
          />
        )}
      </div>
    </Modal>,
    document.body,
  );
}

/**
 * NFR-4 for the kit Modal: names the dialog by its title, moves focus into the body
 * on open and on every step, keeps Tab / Shift+Tab inside the dialog, and closes on Escape.
 */
function useDialogA11y(onClose: () => void, step: number) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  });

  React.useEffect(() => {
    const root = rootRef.current;
    root?.closest('[role="dialog"]')?.setAttribute("aria-labelledby", titleId);
    root?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, [step, titleId]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      const dialog = rootRef.current?.closest<HTMLElement>('[role="dialog"]');
      if (e.key !== "Tab" || !dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const outside = !dialog.contains(active);
      if (e.shiftKey && (active === first || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return { rootRef, titleId };
}
