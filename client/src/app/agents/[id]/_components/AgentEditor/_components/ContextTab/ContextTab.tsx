/* ContextTab — M5 (specs/M5-project-context.md). Attach the active
   repository's Markdown documents to this agent, in order. Attachments are kept
   per repository; every change saves the whole ordered list. */
"use client";

import React from "react";
import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import type { Agent } from "@devdigest/shared";
import { ContextDocsPicker } from "@/components/context-docs-picker";
import { useOwnerContext, useSaveOwnerContext } from "@/lib/hooks/context";
import { useActiveRepo } from "@/lib/repo-context";

const s = {
  wrap: { maxWidth: 860 } satisfies CSSProperties,
  h2: { fontSize: 18, fontWeight: 700, marginBottom: 4 } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)", margin: "0 0 4px" } satisfies CSSProperties,
  repo: { fontSize: 12, color: "var(--text-secondary)", margin: "0 0 14px" } satisfies CSSProperties,
  footer: { fontSize: 12, color: "var(--text-muted)", marginTop: 14 } satisfies CSSProperties,
} as const;

export function ContextTab({ agent }: { agent: Agent }) {
  const t = useTranslations("agents");
  const { repoId, activeRepo } = useActiveRepo();
  const owner = useOwnerContext("agent", agent.id, repoId);
  const save = useSaveOwnerContext("agent", agent.id, repoId);

  return (
    <div style={s.wrap}>
      <h2 style={s.h2}>{t("context.title")}</h2>
      <p style={s.hint}>{t("context.subtitle")}</p>
      {activeRepo && (
        <p className="mono" style={s.repo}>
          {t("context.repo", { repo: activeRepo.full_name })}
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
      />
      <p style={s.footer}>{t("context.footer")}</p>
    </div>
  );
}
