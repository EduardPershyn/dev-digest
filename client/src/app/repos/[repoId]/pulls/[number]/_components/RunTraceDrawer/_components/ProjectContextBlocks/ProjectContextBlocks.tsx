/* ProjectContextBlocks — M5 (specs/M5-project-context.md). The run's project
   context in Prompt assembly: a "Project Context Attached Specs" header with the
   count and tokens of the included documents, then one collapsed block per
   document that expands to the exact text sent (plain text, never rendered as
   HTML). A `missing` entry shows its status and no text. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { ProjectContextEntry } from "@devdigest/shared";
import { PROMPT_COLORS } from "../../constants";
import { formatInt } from "../../helpers";
import { s } from "../../styles";
import { PromptBlock } from "../PromptBlock";

export function ProjectContextBlocks({ entries }: { entries: ProjectContextEntry[] }) {
  const t = useTranslations("runs");
  const included = entries.filter((e) => e.status === "included");
  const tokens = included.reduce((n, e) => n + e.tokens, 0);
  return (
    <div data-testid="project-context-blocks">
      <div style={s.skillsHeader}>
        {t("trace.prompt.projectContextHeader", { count: included.length, tokens: formatInt(tokens) })}
      </div>
      {entries.map((e) =>
        e.status === "included" ? (
          <PromptBlock
            key={e.path}
            label={e.path}
            text={e.text ?? ""}
            color={PROMPT_COLORS.projectContext}
            meta={t("trace.prompt.projectContextMeta", { tokens: formatInt(e.tokens), source: e.source })}
          />
        ) : (
          <div key={e.path} style={s.promptRow} data-testid="project-context-missing">
            <div style={{ ...s.promptHead, cursor: "default" }}>
              <span style={s.promptDot("var(--warn)")} />
              <span className="mono" style={s.promptLabel}>
                {e.path}
              </span>
              <span className="mono" style={{ ...s.promptMeta, marginLeft: "auto", color: "var(--warn)" }}>
                {t("trace.prompt.projectContextMissing", { source: e.source })}
              </span>
            </div>
          </div>
        ),
      )}
    </div>
  );
}
