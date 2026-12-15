/* TargetStep — Export Wizard step 1: the CI target (GitHub Actions only; the
   others are disabled "Coming soon", AC-2) and the target repository, from the
   workspace's imported repositories (AC-3, EC-3). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { CiTarget, Repo } from "@devdigest/shared";
import { TARGETS } from "../../constants";
import { s } from "./styles";

export function TargetStep({
  target,
  onTarget,
  repos,
  reposLoaded,
  repoId,
  onRepo,
}: {
  target: CiTarget;
  onTarget: (t: CiTarget) => void;
  repos: Repo[];
  reposLoaded: boolean;
  repoId: string | null;
  onRepo: (id: string) => void;
}) {
  const t = useTranslations("ci.exportWizard");
  const repoSelectId = React.useId();
  const groupLabelId = React.useId();

  return (
    <div style={s.wrap}>
      <div role="radiogroup" aria-labelledby={groupLabelId} style={s.targets}>
        <span id={groupLabelId} style={s.label}>
          {t("targetLabel")}
        </span>
        {TARGETS.map(({ key, available }) => (
          <label key={key} style={available ? s.target : s.targetDisabled}>
            <input
              type="radio"
              name="ci-target"
              value={key}
              checked={target === key}
              disabled={!available}
              aria-disabled={!available || undefined}
              onChange={() => available && onTarget(key)}
            />
            <span style={s.targetText}>
              <span style={s.targetName}>
                {t(`targets.${key}`)}
                {available ? (
                  <span style={s.recommended}>{t("recommended")}</span>
                ) : (
                  <span style={s.soon}>{t("comingSoon")}</span>
                )}
              </span>
              <span style={s.desc}>{t(`targets.${key}Desc`)}</span>
            </span>
          </label>
        ))}
      </div>

      <div style={s.field}>
        <label htmlFor={repoSelectId} style={s.label}>
          {t("repoLabel")}
        </label>
        {!reposLoaded ? (
          <span style={s.hint}>{t("reposLoading")}</span>
        ) : repos.length === 0 ? (
          <span role="alert" style={s.warn}>
            {t("noRepos")}
          </span>
        ) : (
          <select
            id={repoSelectId}
            className="mono"
            value={repoId ?? ""}
            onChange={(e) => onRepo(e.target.value)}
            style={s.select}
          >
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
