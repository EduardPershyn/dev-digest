/* InstallStep — Export Wizard step 4: Open a PR on `devdigest/ci` or Download ZIP
   (AC-17, AC-19, G-6). While the request runs, Install is disabled and
   LiveLogStream shows its phases (branch → commit → PR); it ends with the PR link
   or the reason it failed, and Download ZIP stays available (AC-18, AC-21). The
   preview's warnings are repeated here, e.g. that this replaces another agent (EC-6). A
   workflow rejected by a rule is handed back to the wizard for Preview (AC-13). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, LiveLogStream, type LogLine } from "@devdigest/ui";
import type { CiExportInputBody, Repo } from "@devdigest/shared";
import { useCiInstall } from "@/lib/hooks/ci";
import { downloadBase64Zip, isPreviewStale, safeGithubUrl, workflowRejection, zipFileName } from "@/lib/ci";
import { s } from "./styles";

/** The branch the PR is opened from; never the default branch (AC-17). */
const CI_BRANCH = "devdigest/ci";

type Method = "open_pr" | "zip";

export function InstallStep({
  agentId,
  repo,
  request,
  fileCount,
  warnings,
  onRejected,
  onStale,
}: {
  agentId: string;
  repo: Repo;
  /** The reviewed export: repo, target, triggers, post-as, workflow text and bundle hash. */
  request: Omit<CiExportInputBody, "action">;
  fileCount: number;
  /** The preview's warnings, repeated before installing (EC-6: another agent is replaced). */
  warnings: string[];
  /** A workflow rejected by a rule (422 with `details.rule`), to be shown on Preview. */
  onRejected: (rejection: { rule: string; message: string }) => void;
  /** The agent changed since the preview (409 `preview_stale`): preview again. */
  onStale: () => void;
}) {
  const t = useTranslations("ci.exportWizard");
  const install = useCiInstall();
  const [method, setMethod] = React.useState<Method>("open_pr");
  const [startedAt, setStartedAt] = React.useState("");
  const zipName = zipFileName(repo.full_name);
  const running = install.isPending;
  const action = install.variables?.input.action ?? method;

  const run = () => {
    setStartedAt(new Date().toTimeString().slice(0, 8));
    install.mutate(
      { agentId, input: { ...request, action: method } },
      {
        onSuccess: (data) => {
          if (data.zip_base64) downloadBase64Zip(data.zip_base64, zipName);
        },
        onError: (err) => {
          const rejection = workflowRejection(err);
          if (rejection) onRejected(rejection);
          else if (isPreviewStale(err)) onStale();
        },
      },
    );
  };

  const log: LogLine[] = [];
  if (install.status !== "idle") {
    const line = (k: LogLine["k"], m: string) => log.push({ t: startedAt, k, m });
    if (action === "open_pr") {
      line("info", t("log.branch", { branch: CI_BRANCH, base: repo.default_branch }));
      line("tool", t("log.commit", { count: fileCount, branch: CI_BRANCH }));
      line("info", t("log.pr", { base: repo.default_branch }));
    } else {
      line("info", t("log.zip", { count: fileCount }));
    }
    if (install.isSuccess) {
      line(
        "result",
        action === "open_pr" ? t("log.prReady", { url: install.data.pr_url ?? "" }) : t("log.zipReady", { file: zipName }),
      );
    }
    if (install.isError) line("error", t("log.failed", { reason: install.error.message }));
  }
  const prUrl = install.isSuccess && action === "open_pr" ? install.data.pr_url : null;
  const prLink = safeGithubUrl(prUrl);

  return (
    <div style={s.wrap}>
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
      <div role="radiogroup" aria-label={t("installMethodLabel")} style={s.methods}>
        <label style={method === "open_pr" ? s.methodOn : s.method}>
          <input
            type="radio"
            name="ci-install-method"
            checked={method === "open_pr"}
            disabled={running}
            onChange={() => setMethod("open_pr")}
          />
          <span style={s.methodText}>
            <span style={s.methodTitle}>{t("methodOpenPr")}</span>
            <span style={s.methodBody}>{t("installCardBody", { repo: repo.full_name, count: fileCount })}</span>
          </span>
        </label>
        <label style={method === "zip" ? s.methodOn : s.method}>
          <input
            type="radio"
            name="ci-install-method"
            checked={method === "zip"}
            disabled={running}
            onChange={() => setMethod("zip")}
          />
          <span style={s.methodText}>
            <span style={s.methodTitle}>{t("methodZip")}</span>
            <span style={s.methodBody}>{t("zipCardBody", { count: fileCount })}</span>
          </span>
        </label>
      </div>

      <div style={s.actions}>
        <Button kind="primary" size="sm" icon={method === "zip" ? "File" : "GitPullRequest"} onClick={run} disabled={running}>
          {running ? t("installing") : t("install")}
        </Button>
      </div>

      {install.status !== "idle" && <LiveLogStream log={log} running={running} height={140} />}

      <div aria-live="polite">
        {install.isError && (
          <div role="alert" style={s.error}>
            {t("installFailed", { reason: install.error.message })}
          </div>
        )}
        {install.isSuccess && action === "open_pr" && (
          <div style={s.done}>
            <span>{t("prReady")}</span>
            {prLink ? (
              <a href={prLink} target="_blank" rel="noreferrer" style={s.link}>
                {t("viewPr")}
              </a>
            ) : (
              prUrl && <span className="mono">{prUrl}</span>
            )}
          </div>
        )}
        {install.isSuccess && action === "zip" && <div style={s.done}>{t("zipReady", { file: zipName })}</div>}
      </div>
    </div>
  );
}
