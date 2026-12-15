import * as t from './schema.js';
import type {
  AgentContextDocRecord,
  AgentRecord,
  AgentVersionRecord,
  BriefRecord,
  CiInstallationRecord,
  CiRunRecord,
  ConventionRecord,
  EvalCaseRecord,
  EvalExpectationRecord,
  EvalRunRecord,
  EvalRunResultRecord,
  FindingRecord,
  IntentRecord,
  PrFileRecord,
  PullRecord,
  RepoRecord,
  ReviewRecord,
  SkillContextDocRecord,
  SkillRecord,
  SkillVersionRecord,
} from '../modules/_shared/records.js';

/**
 * Shared row types inferred from the Drizzle schema — INFRASTRUCTURE ONLY.
 *
 * Repositories use these. Everything inward (services, executors, helpers)
 * types against the domain records in `modules/_shared/records.ts` instead
 * (onion rule `db-only-in-repositories`). The assertions below pin each row to
 * its record: if a migration changes a column, the build fails here rather
 * than letting the domain shape drift.
 */
export type AgentRow = typeof t.agents.$inferSelect;
export type AgentVersionRow = typeof t.agentVersions.$inferSelect;
export type FindingRow = typeof t.findings.$inferSelect;
export type PullRow = typeof t.pullRequests.$inferSelect;
export type AgentRunRow = typeof t.agentRuns.$inferSelect;
export type RepoRow = typeof t.repos.$inferSelect;
export type ReviewRow = typeof t.reviews.$inferSelect;
export type PrFileRow = typeof t.prFiles.$inferSelect;
export type SkillRow = typeof t.skills.$inferSelect;
export type SkillVersionRow = typeof t.skillVersions.$inferSelect;
export type ConventionRow = typeof t.conventions.$inferSelect;
export type PrIntentRow = typeof t.prIntent.$inferSelect;
export type AgentContextDocRow = typeof t.agentContextDocs.$inferSelect;
export type SkillContextDocRow = typeof t.skillContextDocs.$inferSelect;
export type PrBriefRow = typeof t.prBrief.$inferSelect;
export type EvalCaseRow = typeof t.evalCases.$inferSelect;
export type EvalExpectationRow = typeof t.evalExpectations.$inferSelect;
export type EvalRunRow = typeof t.evalRuns.$inferSelect;
export type EvalRunResultRow = typeof t.evalRunResults.$inferSelect;
export type CiInstallationRow = typeof t.ciInstallations.$inferSelect;
export type CiRunRow = typeof t.ciRuns.$inferSelect;

// ---- row ⇔ record drift guard (compile-time only) ---------------------------
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

export type _RowRecordDriftGuard = [
  Assert<Same<RepoRow, RepoRecord>>,
  Assert<Same<AgentRow, AgentRecord>>,
  Assert<Same<AgentVersionRow, AgentVersionRecord>>,
  Assert<Same<PullRow, PullRecord>>,
  Assert<Same<PrFileRow, PrFileRecord>>,
  Assert<Same<ReviewRow, ReviewRecord>>,
  Assert<Same<FindingRow, FindingRecord>>,
  Assert<Same<SkillRow, SkillRecord>>,
  Assert<Same<SkillVersionRow, SkillVersionRecord>>,
  Assert<Same<ConventionRow, ConventionRecord>>,
  Assert<Same<PrIntentRow, IntentRecord>>,
  Assert<Same<AgentContextDocRow, AgentContextDocRecord>>,
  Assert<Same<SkillContextDocRow, SkillContextDocRecord>>,
  Assert<Same<PrBriefRow, BriefRecord>>,
  Assert<Same<EvalCaseRow, EvalCaseRecord>>,
  Assert<Same<EvalExpectationRow, EvalExpectationRecord>>,
  Assert<Same<EvalRunRow, EvalRunRecord>>,
  Assert<Same<EvalRunResultRow, EvalRunResultRecord>>,
  Assert<Same<CiInstallationRow, CiInstallationRecord>>,
  Assert<Same<CiRunRow, CiRunRecord>>,
];
