/* EvalCaseDialog — M6 "Turn into eval case" (SPEC-03 AC-2, AC-7, AC-8, AC-8a, G-1, G-7).
   Prefills the expectation from the finding (accepted → must_find, dismissed →
   must_not_flag draft) and the case it joins (GET preview only). Nothing is stored
   until Save. Portalled to <body>: a judged FindingCard is translucent (opacity),
   which would otherwise dim the dialog. Focus moves in on open; Escape closes. */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, Modal, SelectInput, SeverityBadge, TextInput, type Severity } from "@devdigest/ui";
import type { EvalExpectationKind, FindingRecord } from "@devdigest/shared";
import { useEvalCaseTarget, useSaveEvalCase } from "@/lib/hooks/evals";
import { evalsTabHref } from "@/lib/evals";
import { ApiError } from "@/lib/api";
import {
  alreadyInName,
  buildInput,
  initialFields,
  lineOrderError,
  saveErrorPlacement,
  type ExpectationFields,
} from "./helpers";
import { MODAL_WIDTH, s } from "./styles";

const KINDS: EvalExpectationKind[] = ["must_find", "must_not_flag"];
const FOCUSABLE = "select, input, textarea, button, a[href]";

export function EvalCaseDialog({
  finding,
  agentId,
  onClose,
}: {
  finding: FindingRecord;
  agentId: string;
  onClose: () => void;
}) {
  const t = useTranslations("eval");
  const target = useEvalCaseTarget(finding.id);
  const save = useSaveEvalCase();
  const [fields, setFields] = React.useState<ExpectationFields>(() => initialFields(finding));
  /** null = untouched → the server's suggested name. */
  const [caseNameEdit, setCaseNameEdit] = React.useState<string | null>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const lineErrorId = React.useId();

  const existing = target.data?.existing_case ?? null;
  const alreadyIn = alreadyInName(target.data, save.error);
  const phase = save.isSuccess
    ? "saved"
    : alreadyIn
      ? "already"
      : target.isPending
        ? "loading"
        : target.isError
          ? "error"
          : "form";

  // NFR-6: move focus into the dialog whenever its content changes (open, loaded, saved).
  React.useEffect(() => {
    const body = bodyRef.current;
    (body?.querySelector<HTMLElement>(FOCUSABLE) ?? body)?.focus();
  }, [phase]);

  // NFR-6: Escape closes (the opener restores focus to its button).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const caseName = existing ? null : (caseNameEdit ?? target.data?.suggested_name ?? "");
  const input = buildInput(fields, finding.severity, caseName);
  const orderError = lineOrderError(fields);
  const saveErr = saveErrorPlacement(save.error);
  const lineError = orderError ? t("fromFinding.lineOrder") : saveErr.lines;
  const canSave = phase === "form" && !!input && !orderError && !save.isPending;

  const patch = (p: Partial<ExpectationFields>) => {
    // An edit answers the last server error (e.g. a 422 on the lines); clear it.
    if (save.isError) save.reset();
    setFields((f) => ({ ...f, ...p }));
  };
  const submit = () => {
    if (input && canSave) save.mutate({ findingId: finding.id, input });
  };

  const evalsLink = (
    <Link href={evalsTabHref(agentId)} style={s.link}>
      {t("fromFinding.openEvals")}
    </Link>
  );

  const footer =
    phase === "form" || phase === "loading" ? (
      <div style={s.footer}>
        <span style={s.spacer} />
        <Button kind="secondary" size="sm" onClick={onClose}>
          {t("fromFinding.cancel")}
        </Button>
        <Button kind="primary" size="sm" icon="Check" onClick={submit} disabled={!canSave}>
          {save.isPending ? t("fromFinding.saving") : t("fromFinding.save")}
        </Button>
      </div>
    ) : (
      <div style={s.footer}>
        <span style={s.spacer} />
        <Button kind="secondary" size="sm" onClick={onClose}>
          {t("fromFinding.close")}
        </Button>
      </div>
    );

  return createPortal(
    <Modal width={MODAL_WIDTH} title={t("fromFinding.title")} subtitle={t("fromFinding.subtitle")} onClose={onClose} footer={footer}>
      <div ref={bodyRef} tabIndex={-1} style={s.body}>
        {phase === "loading" && <div style={s.hint}>{t("fromFinding.loading")}</div>}

        {phase === "error" && (
          <span role="alert" style={s.error}>
            {t("fromFinding.loadError", {
              message: target.error instanceof ApiError ? target.error.message : String(target.error),
            })}
          </span>
        )}

        {phase === "already" && alreadyIn && (
          <div role="status" style={s.notice}>
            <div>{t("fromFinding.alreadyIn", { name: alreadyIn })}</div>
            {evalsLink}
          </div>
        )}

        {phase === "saved" && save.data && (
          <div role="status" style={s.notice}>
            <div>
              {save.variables?.input.kind === "must_not_flag"
                ? t("fromFinding.savedDraft", { name: save.data.case.name })
                : t("fromFinding.saved", { name: save.data.case.name })}
            </div>
            {evalsLink}
          </div>
        )}

        {phase === "form" && (
          <>
            <div style={s.field}>
              <label style={s.field}>
                <span style={s.label}>{t("fromFinding.kind")}</span>
                <SelectInput
                  value={fields.kind}
                  onChange={(v) => patch({ kind: v as EvalExpectationKind })}
                  options={KINDS.map((k) => ({ value: k, label: t(`fromFinding.kinds.${k}`) }))}
                  mono={false}
                />
              </label>
              {fields.kind === "must_not_flag" && <span style={s.hint}>{t("fromFinding.draftHint")}</span>}
            </div>

            <label style={s.field}>
              <span style={s.label}>{t("fromFinding.file")}</span>
              <TextInput value={fields.file} onChange={(v) => patch({ file: v })} mono />
            </label>

            <div style={s.field}>
              <div style={s.lineRow}>
                <label style={s.field}>
                  <span style={s.label}>{t("fromFinding.startLine")}</span>
                  <TextInput
                    type="number"
                    min={1}
                    value={fields.startLine}
                    onChange={(v) => patch({ startLine: v })}
                    aria-invalid={!!lineError}
                    aria-describedby={lineError ? lineErrorId : undefined}
                  />
                </label>
                <label style={s.field}>
                  <span style={s.label}>{t("fromFinding.endLine")}</span>
                  <TextInput
                    type="number"
                    min={1}
                    value={fields.endLine}
                    onChange={(v) => patch({ endLine: v })}
                    aria-invalid={!!lineError}
                    aria-describedby={lineError ? lineErrorId : undefined}
                  />
                </label>
              </div>
              {lineError && (
                <span id={lineErrorId} role="alert" style={s.error}>
                  {lineError}
                </span>
              )}
            </div>

            <label style={s.field}>
              <span style={s.label}>{t("fromFinding.titleLabel")}</span>
              <TextInput value={fields.title} onChange={(v) => patch({ title: v })} />
            </label>

            <div style={s.field}>
              <span style={s.label}>{t("fromFinding.severity")}</span>
              <span>
                <SeverityBadge severity={finding.severity as Severity} />
              </span>
            </div>

            {existing ? (
              <div style={s.caseName} title={existing.name}>
                {t("fromFinding.joinsCase", { name: existing.name })}
              </div>
            ) : (
              <div style={s.field}>
                <label style={s.field}>
                  <span style={s.label}>{t("fromFinding.caseName")}</span>
                  <TextInput value={caseName ?? ""} onChange={setCaseNameEdit} mono />
                </label>
                <span style={s.hint}>{t("fromFinding.newCaseHint")}</span>
              </div>
            )}

            {saveErr.other && (
              <span role="alert" style={s.error}>
                {saveErr.other}
              </span>
            )}
          </>
        )}
      </div>
    </Modal>,
    document.body,
  );
}
