import { z } from 'zod';
import type { LLMProvider } from '@devdigest/shared';

export type Severity = 'low' | 'medium' | 'high';

export interface Finding {
  file: string;
  line: number;
  severity: Severity;
  message: string;
}

export interface FindingsSummary {
  headline: string;
  risk: Severity;
  costUsd: number;
}

const RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2 };

const SummarySchema = z.object({
  headline: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
});

export function buildSummaryPrompt(findings: Finding[]): string {
  return [...findings]
    .sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line)
    .map((f) => `- [${f.severity}] ${f.file}:${f.line} ${f.message}`)
    .join('\n');
}

export async function summarizeFindings(
  llm: LLMProvider,
  model: string,
  findings: Finding[],
): Promise<FindingsSummary> {
  if (findings.length === 0) return { headline: 'No findings', risk: 'low', costUsd: 0 };

  const res = await llm.completeStructured({
    model,
    schemaName: 'FindingsSummary',
    schema: SummarySchema,
    messages: [
      { role: 'system', content: 'Summarize these code review findings in one sentence and rate the overall risk.' },
      { role: 'user', content: buildSummaryPrompt(findings) },
    ],
  });

  const worst = findings.reduce<Severity>((acc, f) => (RANK[f.severity] > RANK[acc] ? f.severity : acc), 'low');
  const risk = RANK[res.data.risk] >= RANK[worst] ? res.data.risk : worst;

  return { headline: res.data.headline.trim(), risk, costUsd: res.costUsd };
}
