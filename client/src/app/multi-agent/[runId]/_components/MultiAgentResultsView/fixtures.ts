/* Test fixtures for the multi-agent results page (SPEC-04): one run of three agents on PR #482 —
   Security and Performance done, Style failed — with one 2-agent group and one 1-agent group.
   Imported by the tests of this route's components only. */
import type { FindingRecord, MultiAgentRun, MultiAgentRunAgent } from "@devdigest/shared";

export function finding(over: Partial<FindingRecord> & Pick<FindingRecord, "id">): FindingRecord {
  return {
    severity: "WARNING",
    category: "bug",
    title: "A finding",
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "Why it matters.",
    suggestion: null,
    confidence: 0.8,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "rv",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

export const SECURITY_KEY = finding({
  id: "f-s1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  review_id: "rv-s",
});
export const SECURITY_TEST = finding({
  id: "f-s2",
  severity: "SUGGESTION",
  category: "test",
  title: "Missing test for the limiter",
  file: "src/api.ts",
  start_line: 40,
  end_line: 44,
  review_id: "rv-s",
});
export const PERF_KEY = finding({
  id: "f-p1",
  severity: "WARNING",
  category: "security",
  title: "Stripe key committed",
  file: "src/config.ts",
  start_line: 11,
  end_line: 12,
  review_id: "rv-p",
});

export function agentRun(over: Partial<MultiAgentRunAgent> & Pick<MultiAgentRunAgent, "run_id">): MultiAgentRunAgent {
  return {
    agent_id: null,
    agent_name: null,
    provider: "openai",
    model: "gpt-4.1",
    status: "done",
    error: null,
    duration_ms: 1000,
    tokens_in: 1000,
    tokens_out: 100,
    cost_usd: 0.01,
    score: null,
    verdict: null,
    summary: null,
    findings: [],
    ...over,
  };
}

export const SECURITY = agentRun({
  run_id: "run-s",
  agent_id: "agent-s",
  agent_name: "Security",
  duration_ms: 8200,
  cost_usd: 0.06,
  score: 72,
  verdict: "request_changes",
  summary: "One committed secret and a missing test.",
  findings: [SECURITY_KEY, SECURITY_TEST],
});
export const PERF = agentRun({
  run_id: "run-p",
  agent_id: "agent-p",
  agent_name: "Performance",
  duration_ms: 7400,
  cost_usd: 0.05,
  score: 85,
  verdict: "comment",
  summary: "Mostly fine.",
  findings: [PERF_KEY],
});
export const STYLE = agentRun({
  run_id: "run-t",
  agent_id: "agent-t",
  agent_name: "Style",
  status: "failed",
  error: "No API key configured for openai",
  duration_ms: null,
  cost_usd: null,
  tokens_in: null,
  tokens_out: null,
});

export const RUN: MultiAgentRun = {
  id: "mar-1",
  pr_id: "pr-482",
  pr_number: 482,
  pr_title: "Add rate limiting",
  repo_full_name: "acme/shop",
  head_sha: "abc123",
  ran_at: "2026-12-15T10:00:00Z",
  agents: [SECURITY, PERF, STYLE],
  groups: [
    {
      id: SECURITY_KEY.id,
      file: "src/config.ts",
      start_line: 11,
      end_line: 11,
      title: SECURITY_KEY.title,
      members: [
        { finding_id: SECURITY_KEY.id, agent_id: "agent-s", run_id: "run-s", severity: "CRITICAL", title: SECURITY_KEY.title },
        { finding_id: PERF_KEY.id, agent_id: "agent-p", run_id: "run-p", severity: "WARNING", title: PERF_KEY.title },
      ],
      conflict: true,
    },
    {
      id: SECURITY_TEST.id,
      file: "src/api.ts",
      start_line: 40,
      end_line: 44,
      title: SECURITY_TEST.title,
      members: [
        { finding_id: SECURITY_TEST.id, agent_id: "agent-s", run_id: "run-s", severity: "SUGGESTION", title: SECURITY_TEST.title },
      ],
      conflict: true,
    },
  ],
};
