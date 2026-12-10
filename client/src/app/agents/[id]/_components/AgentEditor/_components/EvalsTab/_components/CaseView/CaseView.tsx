/* CaseView — one eval case (SPEC-03 AC-6, AC-10, AC-12): rename (empty rejected
   here; a 409 duplicate or 422 from the server shown on the name), delete the
   case, the read-only diff snapshot and PR description rendered as text in
   <pre>, and its expectations (ExpectationRow: confirm / edit / delete). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, TextInput } from "@devdigest/ui";
import { useDeleteEvalCase, useEvalCase, useRenameEvalCase } from "@/lib/hooks/evals";
import { ApiError } from "@/lib/api";
import { ExpectationRow } from "./ExpectationRow";
import { s } from "./styles";

export function CaseView({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const t = useTranslations("eval.evalsTab.case");
  const { data: c, isPending, error } = useEvalCase(caseId);
  const rename = useRenameEvalCase();
  const del = useDeleteEvalCase();
  /** null = untouched → the stored name. */
  const [nameEdit, setNameEdit] = React.useState<string | null>(null);
  const nameErrorId = React.useId();

  if (isPending) return <div style={{ ...s.wrap, ...s.muted }}>{t("loading")}</div>;
  if (error || !c) {
    return (
      <div role="alert" style={{ ...s.wrap, ...s.error }}>
        {error instanceof ApiError ? error.message : String(error)}
      </div>
    );
  }

  const name = nameEdit ?? c.name;
  const empty = name.trim() === "";
  const nameError = empty
    ? t("nameRequired")
    : rename.error
      ? rename.error instanceof ApiError
        ? rename.error.message
        : String(rename.error)
      : null;
  const canRename = !empty && name.trim() !== c.name && !rename.isPending;

  const onName = (v: string) => {
    if (rename.isError) rename.reset();
    setNameEdit(v);
  };
  const submitRename = () => {
    if (canRename) rename.mutate({ id: c.id, name: name.trim() }, { onSuccess: () => setNameEdit(null) });
  };
  const removeCase = () => {
    if (window.confirm(t("deleteConfirm", { name: c.name }))) del.mutate(c.id, { onSuccess: onClose });
  };

  return (
    <div style={s.wrap}>
      <div style={s.topRow}>
        <Button kind="ghost" size="sm" icon="ChevronLeft" onClick={onClose}>
          {t("back")}
        </Button>
        {c.head_sha && <span style={s.meta}>{t("headSha", { sha: c.head_sha.slice(0, 7) })}</span>}
        <span style={s.spacer} />
        <Button kind="danger" size="sm" icon="Trash" onClick={removeCase} disabled={del.isPending}>
          {t("deleteCase")}
        </Button>
      </div>
      {del.error && (
        <div role="alert" style={s.error}>
          {del.error instanceof ApiError ? del.error.message : String(del.error)}
        </div>
      )}

      <div>
        <div style={s.nameRow}>
          <label style={s.nameField}>
            <span style={s.label}>{t("name")}</span>
            <TextInput
              value={name}
              onChange={onName}
              mono
              aria-invalid={!!nameError}
              aria-describedby={nameError ? nameErrorId : undefined}
            />
          </label>
          <Button kind="secondary" onClick={submitRename} disabled={!canRename}>
            {t("rename")}
          </Button>
        </div>
        {nameError && (
          <div id={nameErrorId} role={empty ? undefined : "alert"} style={s.error}>
            {nameError}
          </div>
        )}
      </div>

      <div>
        <div style={s.sectionLabel}>{t("expectations")}</div>
        {c.expectations.length === 0 ? (
          <div style={s.muted}>{t("noExpectations")}</div>
        ) : (
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>{t("columns.kind")}</th>
                <th style={s.th}>{t("columns.file")}</th>
                <th style={s.th}>{t("columns.lines")}</th>
                <th style={s.th}>{t("columns.title")}</th>
                <th style={s.th}>{t("columns.status")}</th>
                <th style={s.th}>{t("columns.source")}</th>
                <th style={s.th}>{t("columns.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {c.expectations.map((e) => (
                <ExpectationRow key={e.id} e={e} />
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <div style={s.sectionLabel}>{t("diff")}</div>
        <pre className="mono" style={s.pre}>
          {c.diff}
        </pre>
      </div>

      {c.pr_description && (
        <div>
          <div style={s.sectionLabel}>{t("description")}</div>
          <pre style={{ ...s.pre, whiteSpace: "pre-wrap" }}>{c.pr_description}</pre>
        </div>
      )}
    </div>
  );
}
