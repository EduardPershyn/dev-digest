/* SkillContextTab — M5 (specs/M5-project-context.md). "Project context to
   use": the active repository's documents attached to this skill, in order.
   Every agent using the skill inherits them (R16); attachments are kept per
   repository and every change saves the whole ordered list. */
"use client";

import React from "react";
import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { ContextDocsPicker } from "@/components/context-docs-picker";
import { useOwnerContext, useSaveOwnerContext } from "@/lib/hooks/context";
import type { SkillDetail } from "@/lib/hooks/skills";
import { useActiveRepo } from "@/lib/repo-context";

const s = {
  wrap: { maxWidth: 860 } satisfies CSSProperties,
  h2: { fontSize: 18, fontWeight: 700, marginBottom: 4 } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)", margin: "0 0 4px" } satisfies CSSProperties,
  inherit: {
    fontSize: 13,
    color: "var(--text-secondary)",
    margin: "8px 0 4px",
    padding: "8px 12px",
    borderRadius: 7,
    background: "var(--accent-bg)",
  } satisfies CSSProperties,
  agents: { fontSize: 12, color: "var(--text-muted)", margin: "0 0 4px" } satisfies CSSProperties,
  repo: { fontSize: 12, color: "var(--text-secondary)", margin: "0 0 14px" } satisfies CSSProperties,
} as const;

export function SkillContextTab({ skill }: { skill: Pick<SkillDetail, "id" | "agents"> }) {
  const t = useTranslations("skills");
  const { repoId, activeRepo } = useActiveRepo();
  const owner = useOwnerContext("skill", skill.id, repoId);
  const save = useSaveOwnerContext("skill", skill.id, repoId);
  const agents = skill.agents ?? [];

  return (
    <div style={s.wrap}>
      <h2 style={s.h2}>{t("editor.context.title")}</h2>
      <p style={s.hint}>{t("editor.context.subtitle")}</p>
      <p style={s.inherit}>{t("editor.context.inherit")}</p>
      <p style={s.agents}>
        {t("editor.context.inheritAgents", { count: agents.length, names: agents.map((a) => a.name).join(", ") })}
      </p>
      {activeRepo && (
        <p className="mono" style={s.repo}>
          {t("editor.context.repo", { repo: activeRepo.full_name })}
        </p>
      )}
      <ContextDocsPicker
        repoId={repoId}
        attached={owner.data?.paths}
        attachedError={owner.isError}
        onRetryAttached={() => void owner.refetch()}
        onSave={(paths) => save.mutate(paths)}
        saving={save.isPending}
        saveError={save.isError}
        serialization
      />
    </div>
  );
}
