/* TraceBody — the Trace tab content: Configuration, Stats, Findings, Prompt
   assembly, Tool calls, and Raw output sections for one persisted RunTrace. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { RunTrace, FindingRecord } from "@devdigest/shared";
import { PROMPT_COLORS } from "../../constants";
import { formatInt, formatSeconds } from "../../helpers";
import { formatCost, formatTokens } from "@/components/run-cost-badge";
import { s } from "../../styles";
import { TraceSection } from "../TraceSection";
import { ToolCallRow } from "../ToolCallRow";
import { PromptBlock } from "../PromptBlock";
import { FindingsSection } from "../FindingsSection";
import { ProjectContextBlocks } from "../ProjectContextBlocks";
import { Row, Stat } from "../atoms";

export function TraceBody({ trace, findings }: { trace: RunTrace; findings: FindingRecord[] }) {
  const t = useTranslations("runs");
  const stats = trace.stats;
  const skillBlocks = trace.prompt_assembly.skill_blocks ?? [];
  const skillTokens = skillBlocks.reduce((n, b) => n + b.tokens, 0);
  const intentBlock = trace.prompt_assembly.intent_block;
  const scope = trace.scope_filter;
  const projectContext = trace.project_context ?? [];
  return (
    <>
      <TraceSection icon="Settings" title={t("trace.configuration")}>
        <div style={s.configList}>
          <Row label={t("trace.config.model")}>
            <span className="mono" style={s.configModel}>
              {trace.config.model}
            </span>
          </Row>
          <Row label={t("trace.config.provider")}>
            <span className="mono" style={s.configProvider}>
              {trace.config.provider ?? "—"}
            </span>
          </Row>
          <Row label={t("trace.config.memoryPulled")}>
            <span>{t("trace.config.items", { count: trace.memory_pulled.length })}</span>
          </Row>
          <Row label={t("trace.config.specsRead")}>
            <div style={s.specsWrap}>
              {trace.specs_read.length === 0 ? (
                <span style={s.specsNone}>{t("trace.config.none")}</span>
              ) : (
                trace.specs_read.map((sp, i) => (
                  <span key={i} className="mono" style={s.spec}>
                    {sp}
                  </span>
                ))
              )}
            </div>
          </Row>
        </div>
      </TraceSection>

      <TraceSection
        icon="Gauge"
        title={t("trace.stats")}
        right={
          <Badge color="var(--ok)" bg="var(--ok-bg)" icon="Check">
            {stats.grounding}
          </Badge>
        }
      >
        <div style={s.statsRow}>
          <Stat label={t("trace.stat.duration")} val={formatSeconds(stats.duration_ms)} />
          <Stat label={t("trace.stat.tokens")} val={formatTokens(stats.tokens_in, stats.tokens_out)} />
          <Stat label={t("trace.stat.cost")} val={formatCost(stats.cost_usd)} />
          <Stat label={t("trace.stat.findings")} val={stats.findings} />
        </div>
      </TraceSection>

      <FindingsSection findings={findings} />
      {scope && scope.hidden_count + scope.collapsed_count > 0 && (
        // M3 — what the intent scope filter took out of (or folded into) the findings above.
        <div style={s.scopeFilter}>
          {t("trace.scopeFilter", { hidden: scope.hidden_count, collapsed: scope.collapsed_count })}
        </div>
      )}

      <TraceSection icon="FileText" title={t("trace.promptAssembly")} defaultOpen={false}>
        <PromptBlock label={t("trace.prompt.system")} text={trace.prompt_assembly.system} color={PROMPT_COLORS.system} />
        {skillBlocks.length > 0 ? (
          // M2 — one block per skill, in prompt order, with what each one costs.
          <div data-testid="skill-blocks">
            <div style={s.skillsHeader}>
              {t("trace.prompt.skillsHeader", { count: skillBlocks.length, tokens: formatInt(skillTokens) })}
            </div>
            {skillBlocks.map((b) => (
              <PromptBlock
                key={b.skill_id}
                label={t("trace.prompt.skillBlock", { name: b.name, version: b.version })}
                text={b.text}
                color={PROMPT_COLORS.skills}
                meta={t("trace.prompt.skillTokens", { tokens: formatInt(b.tokens) })}
              />
            ))}
          </div>
        ) : (
          trace.prompt_assembly.skills != null && (
            // Traces from before M2: one joined Skills block.
            <PromptBlock label={t("trace.prompt.skills")} text={trace.prompt_assembly.skills} color={PROMPT_COLORS.skills} />
          )
        )}
        {trace.prompt_assembly.memory != null && (
          <PromptBlock label={t("trace.prompt.memory")} text={trace.prompt_assembly.memory} color={PROMPT_COLORS.memory} />
        )}
        {trace.prompt_assembly.repo_map != null && (
          <PromptBlock label={t("trace.prompt.repoMap")} text={trace.prompt_assembly.repo_map} color={PROMPT_COLORS.repoMap} />
        )}
        {projectContext.length > 0 ? (
          // M5 — one block per attached document, with what each one costs.
          <ProjectContextBlocks entries={projectContext} />
        ) : (
          trace.prompt_assembly.specs != null && (
            // Traces without per-document entries: one joined block.
            <PromptBlock label={t("trace.prompt.specs")} text={trace.prompt_assembly.specs} color={PROMPT_COLORS.specs} />
          )
        )}
        {trace.prompt_assembly.callers != null && (
          <PromptBlock label={t("trace.prompt.callers")} text={trace.prompt_assembly.callers} color={PROMPT_COLORS.callers} />
        )}
        {intentBlock && (
          <PromptBlock
            label={t("trace.prompt.intent", { tokens: formatInt(intentBlock.tokens) })}
            text={intentBlock.text}
            color={PROMPT_COLORS.intent}
            meta={t("trace.prompt.intentMeta", {
              confidence: intentBlock.confidence,
              sources: intentBlock.sources_used,
              missing: intentBlock.missing,
            })}
          />
        )}
        <PromptBlock label={t("trace.prompt.user")} text={trace.prompt_assembly.user} color={PROMPT_COLORS.user} />
      </TraceSection>

      <TraceSection
        icon="Wrench"
        title={t("trace.toolCalls")}
        right={<Badge color="var(--text-muted)">{trace.tool_calls.length}</Badge>}
      >
        {trace.tool_calls.length === 0 ? (
          <span style={s.noToolCalls}>{t("trace.noToolCalls")}</span>
        ) : (
          trace.tool_calls.map((tc, i) => <ToolCallRow key={i} tc={tc} />)
        )}
      </TraceSection>

      <TraceSection icon="Code" title={t("trace.rawOutput")} defaultOpen={false}>
        <pre className="mono" style={s.rawPre}>
          {trace.raw_output || "—"}
        </pre>
      </TraceSection>
    </>
  );
}
