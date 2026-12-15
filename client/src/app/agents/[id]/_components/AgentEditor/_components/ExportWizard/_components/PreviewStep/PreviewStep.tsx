/* PreviewStep — Export Wizard step 2: the bundle's files on the left, the
   selected file on the right (AC-5). Only the workflow is editable (a textarea);
   every other file is read-only text, and the built runner is shown by size.
   Shows the preview's warnings, a failed preview, and a workflow rejected on
   install with the rule it broke (AC-13). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiFile } from "@devdigest/shared";
import { sizeInKb } from "@/lib/ci";
import { s } from "./styles";

export function PreviewStep({
  files,
  loading,
  error,
  rejection,
  refreshed = false,
  warnings,
  workflow,
  onWorkflow,
}: {
  files: CiFile[];
  loading: boolean;
  /** Why the preview failed (e.g. the runner bundle is not built), or null. */
  error: string | null;
  /** The rule a hand-edited workflow broke on install (AC-13), or null. */
  rejection: { rule: string; message: string } | null;
  /** The files were generated again because the agent changed before Install. */
  refreshed?: boolean;
  warnings: string[];
  /** The workflow text as it will be installed (generated or hand-edited). */
  workflow: string;
  onWorkflow: (text: string) => void;
}) {
  const t = useTranslations("ci.exportWizard");
  const [picked, setPicked] = React.useState<string | null>(null);
  const selected = files.find((f) => f.path === picked) ?? files[0];

  return (
    <div style={s.wrap}>
      {refreshed && (
        <div role="status" style={s.warnings}>
          {t("previewRefreshed")}
        </div>
      )}
      {rejection && (
        <div role="alert" style={s.error}>
          {t("ruleRejected", { rule: rejection.rule, message: rejection.message })}
        </div>
      )}
      {error && (
        <div role="alert" style={s.error}>
          {t("previewError", { message: error })}
        </div>
      )}
      {warnings.length > 0 && (
        <div role="status" style={s.warnings}>
          <span style={s.warningsTitle}>{t("warningsLabel")}</span>
          <ul style={s.warningList}>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <div style={s.hint}>{t("generating")}</div>
      ) : files.length > 0 ? (
        <div style={s.split}>
          <div style={s.list}>
            <span style={s.listTitle}>{t("filesLabel")}</span>
            <ul aria-label={t("filesLabel")} style={s.ul}>
              {files.map((f) => (
                <li key={f.path}>
                  <button
                    type="button"
                    aria-current={f.path === selected?.path ? "true" : undefined}
                    onClick={() => setPicked(f.path)}
                    style={f.path === selected?.path ? s.fileActive : s.file}
                  >
                    <span className="mono" style={s.path}>
                      {f.path}
                    </span>
                    <span style={f.editable ? s.editable : s.readOnly}>
                      {f.editable ? t("editable") : t("readOnly")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div style={s.pane}>{selected && <FilePane file={selected} workflow={workflow} onWorkflow={onWorkflow} />}</div>
        </div>
      ) : null}
    </div>
  );
}

function FilePane({
  file,
  workflow,
  onWorkflow,
}: {
  file: CiFile;
  workflow: string;
  onWorkflow: (text: string) => void;
}) {
  const t = useTranslations("ci.exportWizard");
  if (file.editable) {
    return (
      <textarea
        aria-label={file.path}
        className="mono"
        value={workflow}
        spellCheck={false}
        onChange={(e) => onWorkflow(e.target.value)}
        style={s.textarea}
      />
    );
  }
  if (file.contents === null) {
    return <div style={s.hint}>{t("runnerFile", { kb: sizeInKb(file.size_bytes) })}</div>;
  }
  return (
    <pre aria-label={file.path} className="mono" style={s.pre}>
      {file.contents === "" ? t("emptyFile") : file.contents}
    </pre>
  );
}
