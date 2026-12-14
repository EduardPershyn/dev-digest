/* ExpectationRow — one expectation of a case (SPEC-03 AC-6, AC-10): kind, file,
   line range, title, status, source; Confirm (drafts only), inline edit, delete. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { EvalExpectation, EvalExpectationKind } from "@devdigest/shared";
import { useConfirmExpectation, useDeleteExpectation, usePatchExpectation } from "@/lib/hooks/evals";
import { ApiError } from "@/lib/api";
import { expectationSource, lineRange, toDraft, toPatch, type ExpectationDraft } from "./helpers";
import { s } from "./styles";

const KINDS: EvalExpectationKind[] = ["must_find", "must_not_flag"];
const SOURCE_KEY = {
  seed: "evalsTab.sourceSeed",
  deleted: "evalsTab.sourceDeleted",
  finding: "evalsTab.case.sourceFinding",
} as const;

export function ExpectationRow({ e }: { e: EvalExpectation }) {
  const t = useTranslations("eval");
  const patch = usePatchExpectation();
  const confirm = useConfirmExpectation();
  const del = useDeleteExpectation();
  const [draft, setDraft] = React.useState<ExpectationDraft | null>(null);

  const error = [patch.error, confirm.error, del.error].find(Boolean);
  const errorText = error ? (error instanceof ApiError ? error.message : String(error)) : null;
  const isDraft = e.status === "draft";
  const busy = patch.isPending || confirm.isPending || del.isPending;
  const body = draft ? toPatch(draft) : null;

  const set = (p: Partial<ExpectationDraft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const save = () => {
    if (body) patch.mutate({ id: e.id, patch: body }, { onSuccess: () => setDraft(null) });
  };
  const remove = () => {
    if (window.confirm(t("evalsTab.case.deleteExpectationConfirm"))) del.mutate(e.id);
  };

  const errorCell = errorText && (
    <div role="alert" style={s.error}>
      {errorText}
    </div>
  );

  if (draft) {
    return (
      <tr>
        <td style={s.td}>
          <select
            aria-label={t("evalsTab.case.columns.kind")}
            style={s.input}
            value={draft.kind}
            onChange={(ev) => set({ kind: ev.target.value as EvalExpectationKind })}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`fromFinding.kinds.${k}`)}
              </option>
            ))}
          </select>
        </td>
        <td style={s.td}>
          <input aria-label={t("evalsTab.case.columns.file")} style={s.input} value={draft.file} onChange={(ev) => set({ file: ev.target.value })} />
        </td>
        <td style={s.td}>
          <input aria-label={t("evalsTab.case.startLine")} type="number" min={1} style={{ ...s.input, ...s.lineInput }} value={draft.startLine} onChange={(ev) => set({ startLine: ev.target.value })} />
          <input aria-label={t("evalsTab.case.endLine")} type="number" min={1} style={{ ...s.input, ...s.lineInput }} value={draft.endLine} onChange={(ev) => set({ endLine: ev.target.value })} />
        </td>
        <td style={s.td}>
          <input aria-label={t("evalsTab.case.columns.title")} style={s.input} value={draft.title} onChange={(ev) => set({ title: ev.target.value })} />
        </td>
        <td style={s.td}>
          <span style={s.status(isDraft)}>{isDraft ? t("evalsTab.case.statusDraft") : t("evalsTab.case.statusConfirmed")}</span>
        </td>
        <td style={s.td}>{t(SOURCE_KEY[expectationSource(e)])}</td>
        <td style={s.td}>
          <div style={s.actions}>
            <Button kind="primary" size="sm" onClick={save} disabled={!body || busy}>
              {t("evalsTab.case.save")}
            </Button>
            <Button kind="secondary" size="sm" onClick={() => setDraft(null)}>
              {t("evalsTab.case.cancel")}
            </Button>
          </div>
          {errorCell}
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td style={s.td}>{t(`fromFinding.kinds.${e.kind}`)}</td>
      <td style={{ ...s.td, ...s.mono }}>
        <div style={s.truncate} title={e.file}>
          {e.file}
        </div>
      </td>
      <td style={{ ...s.td, ...s.mono }}>{lineRange(e.start_line, e.end_line)}</td>
      <td style={s.td}>
        <div style={s.truncate} title={e.title}>
          {e.title}
        </div>
      </td>
      <td style={s.td}>
        <span style={s.status(isDraft)}>{isDraft ? t("evalsTab.case.statusDraft") : t("evalsTab.case.statusConfirmed")}</span>
      </td>
      <td style={s.td}>{t(SOURCE_KEY[expectationSource(e)])}</td>
      <td style={s.td}>
        <div style={s.actions}>
          {isDraft && (
            <Button kind="primary" size="sm" icon="Check" onClick={() => confirm.mutate(e.id)} disabled={busy}>
              {t("evalsTab.case.confirm")}
            </Button>
          )}
          <Button kind="ghost" size="sm" icon="Edit" onClick={() => setDraft(toDraft(e))} disabled={busy}>
            {t("evalsTab.edit")}
          </Button>
          <Button kind="danger" size="sm" icon="Trash" onClick={remove} disabled={busy}>
            {t("evalsTab.delete")}
          </Button>
        </div>
        {errorCell}
      </td>
    </tr>
  );
}
