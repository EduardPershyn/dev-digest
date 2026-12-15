/* ConfigureStep — Export Wizard step 3: the pull_request trigger events and the
   publishing method (AC-14), the secrets the workflow expects and how to block a
   merge through a required check (AC-15). With no trigger selected it says why
   Continue is disabled (AC-16). A change is reported to the wizard, which asks
   before replacing a hand-edited workflow and regenerates it. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiPostAs, CiTrigger } from "@devdigest/shared";
import { POST_AS, TRIGGERS } from "../../constants";
import { s } from "./styles";

export interface CiConfig {
  triggers: CiTrigger[];
  postAs: CiPostAs;
}

export function ConfigureStep({
  config,
  onChange,
  jobName,
}: {
  config: CiConfig;
  onChange: (next: CiConfig) => void;
  /** The workflow job to mark as a required status check (AC-12). */
  jobName: string;
}) {
  const t = useTranslations("ci.exportWizard");
  const triggerLabelId = React.useId();
  const postAsLabelId = React.useId();

  const toggleTrigger = (tr: CiTrigger) => {
    const on = config.triggers.includes(tr);
    // Keep the canonical order whatever the click order.
    const triggers = TRIGGERS.filter((x) => (x === tr ? !on : config.triggers.includes(x)));
    onChange({ ...config, triggers });
  };

  return (
    <div style={s.wrap}>
      <fieldset aria-labelledby={triggerLabelId} style={s.fieldset}>
        <span id={triggerLabelId} style={s.label}>
          {t("triggerLabel")}
        </span>
        <span style={s.hint}>{t("triggerHint")}</span>
        <div style={s.chips}>
          {TRIGGERS.map((tr) => (
            <label key={tr} style={config.triggers.includes(tr) ? s.chipOn : s.chip}>
              <input type="checkbox" checked={config.triggers.includes(tr)} onChange={() => toggleTrigger(tr)} />
              <span className="mono">{t(`triggers.${tr}`)}</span>
            </label>
          ))}
        </div>
        {config.triggers.length === 0 && (
          <span role="alert" style={s.warn}>
            {t("triggerRequired")}
          </span>
        )}
      </fieldset>

      <fieldset aria-labelledby={postAsLabelId} style={s.fieldset}>
        <span id={postAsLabelId} style={s.label}>
          {t("postResultsLabel")}
        </span>
        <div role="radiogroup" aria-labelledby={postAsLabelId} style={s.radios}>
          {POST_AS.map(({ key, labelKey }) => (
            <label key={key} style={s.radio}>
              <input
                type="radio"
                name="ci-post-as"
                value={key}
                checked={config.postAs === key}
                onChange={() => onChange({ ...config, postAs: key })}
              />
              <span>{t(`postAs.${labelKey}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section style={s.box}>
        <span style={s.label}>{t("secretsTitle")}</span>
        <ul style={s.secrets}>
          <li>
            <code className="mono">OPENROUTER_API_KEY</code> — {t("secretOpenrouter")}
          </li>
          <li>
            <code className="mono">GITHUB_TOKEN</code> — {t("secretGithubToken")}
          </li>
        </ul>
      </section>

      <section style={s.info}>
        <span style={s.label}>{t("requiredCheckTitle")}</span>
        <span>{t("requiredCheckBody", { job: jobName })}</span>
      </section>
    </div>
  );
}
