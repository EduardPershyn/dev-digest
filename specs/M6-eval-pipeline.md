# Eval Pipeline — regression dataset for reviewer agents
- **Spec ID:** SPEC-03 · **Status:** done
- **Supersedes:** none (the template's unused `eval_runs` per-case table and `EvalRun` / `EvalCase` /
  `EvalRunRecord` / `EvalDashboard` placeholder contracts are replaced; no earlier spec decided them)
- **Milestone:** M6 · **Packages:** server, client (+ both `@devdigest/shared` copies); reuses
  `reviewer-core` unchanged
- **Owner:** Eduard Pershyn · **Branch:** `feat/m6-eval-pipeline`
- **Plan:** [M6-eval-pipeline.plan.md](M6-eval-pipeline.plan.md) (written by implementation-planner once the Specification is approved)

# Specification
<!-- Written by spec-creator. Rules: .claude/skills/spec-creator/reference.md -->

## Problem & Motivation
A workspace owner tunes a reviewer agent by editing its system prompt, model or attached skills, then
judges the result by eye on whatever PR is open. Nothing tells them whether the change found more real
problems, raised more false alarms, or cited lines that don't exist, so a "better" prompt can quietly
lose recall. The owner already produces the ground truth: every **accepted** finding is a confirmed
true positive and every **dismissed** one a candidate false positive, at an exact `file:line`. This
feature turns those judgments into a fixed regression dataset stored in Postgres, runs an agent against
it on demand, scores the output mechanically (no LLM judge), and keeps a run history so two
configurations can be compared on recall, precision and grounding. The schema already holds empty
`eval_cases` / `eval_runs` tables and placeholder contracts from the template; the `eval` message
namespace exists in the client; `agent_versions` already snapshots every config change.

## Requirements
From the owner's brief (2026-12-10, the L06 homework "Eval Pipeline for DevDigest").
- R1 The user can convert an accepted or dismissed finding into an eval case, with a **Turn into eval
  case** button on `FindingCard`.
- R2 An accepted finding creates a `must_find` expectation; a dismissed finding creates a
  `must_not_flag` **draft** that the user must confirm.
- R3 A finding can be reviewed before it is saved as an eval case; the user can review and edit the
  saved expected result.
- R4 The user can run the agent against a fixed dataset: `POST /agents/:id/eval-runs`. Each run
  captures a snapshot of the cases and the agent's configuration version.
- R5 The user sees the run's metrics — recall, precision, grounding pass rate — and the number of
  invalid citations.
- R6 The user can open run history and compare two runs (two configurations).
- R7 Each run shows its model, prompt version, dataset version and cost, and stores the dataset
  version, agent configuration and model.
- R8 Cases are stored in Postgres alongside their source findings: `eval_cases`, `eval_runs` and, if
  needed, `eval_run_results`, with Zod contracts from the template.
- R9 Scoring is implemented in code with the **same file + overlapping line range** rule and makes no
  LLM calls; its limitations are documented in this spec.
- R10 The `AgentEditor` gains an **Evals** tab with the list of cases, the run history and a comparison
  of two runs.
- R11 The left sidebar gains an **Eval Dashboard** showing recent runs and their statuses.
- R12 A sensitivity test is run: baseline → modified prompt → deliberately bad prompt; the metrics
  respond predictably, and changing the system prompt noticeably affects at least one metric.
- R13 Mechanical matching uses no LLM-as-judge. An explanation-quality evaluation, if ever added, is a
  separate metric and never part of mechanical recall.
- R14 `cd server && pnpm verify:l06` (`"verify:l06": "vitest run <paths>"` in `server/package.json`)
  checks the pipeline without calling a model. Its tests cover: scoring (`must_find` matches on same
  file + overlapping lines; `must_not_flag` lowers precision; no LLM call); snapshot isolation (a case
  changed after a run starts doesn't affect that run); the server and client copies of the Zod
  contracts are identical; optionally, an integration test that the migrations apply and the eval
  routes respond, skipped when Docker is unavailable.
- R15 The dataset holds at least 8 curated cases.
- R16 Vitest tests are written alongside the implementation, scoring first. The PR briefly describes
  what `verify:l06` checks.
- R17 2026-12-10: one eval case is one PR diff snapshot with a list of expectations. Turning a second
  finding from the same PR into a case adds an expectation to that case instead of creating a new one.
- R18 2026-12-10: precision ignores findings that no expectation mentions:
  precision = matched `must_find` ÷ (matched `must_find` + hit `must_not_flag`).
- R19 2026-12-10: the UI contains only what the brief lists; the extras in the designs are out of scope.
- R20 2026-12-10: the whole feature is one spec.
- R21 2026-12-10 (Q-1): the review dialog saves a `must_not_flag` as a draft; the user confirms it
  later in the agent's Evals tab, and a draft is left out of runs until then.
- R22 2026-12-10 (Q-2): a run whose cases partly error out ends `done`, with metrics over the scored
  cases and the errored-case count shown; it ends `failed` only when no case was scored.
- R23 2026-12-10 (Q-3): "noticeably" in the sensitivity test means the bad prompt's recall or
  precision is at least 0.20 below the baseline's.
- R24 2026-12-10 (Q-4): an expectation from a full-file finding kind (`secret_leak`,
  `lethal_trifecta`, `phantom`, `hook`) only needs its file to be in the case's diff, as in the
  grounding gate.
- R25 2026-12-10 (F2.1): a skills-lookup failure at run start runs the eval with no skills and only
  logs a server warning; the run and case results don't record it.

## Goals / Non-goals
- Goal: a change to an agent's prompt, model or skills can be judged by re-running a fixed,
  versioned dataset and reading three mechanical numbers, for one model call per case per run.
- Goal: every number is reproducible from stored data: the run keeps its own copy of the cases and
  of the agent configuration it ran with.
- Non-goal: LLM-as-judge or explanation-quality scoring — R13; matching is mechanical on `file:line`.
- Non-goal: eval cases owned by **skills** (`owner_kind: 'skill'`) — the brief is about the review
  agent; skill quality is measured by the `evals/` package (`pnpm eval:*`).
- Non-goal: running repo-intel, project context, memory or intent classification inside an eval run —
  they read the live clone or call a model, so the same case would not give the same input twice
  (see AC-15). **[P]**
- Non-goal (R19): from the designs — the metric trend chart, the system-prompt diff and **Promote** in
  the compare dialog, running a single case, **New eval case** from scratch with a hand-written diff,
  **Run on save**, **Run all agents**, the date-range filter, the "precision dipped" banner, per-case
  play/edit icons beyond the edit and delete the brief needs.
- Non-goal: cancelling a running eval run — not in the brief; a run is bounded by AC-29.
- Non-goal: an MCP tool or CI output for eval runs — no requirement asks for it.
- Non-goal: using `evals/` (the Claude Code harness evals) for this feature — it evaluates skills and
  subagents of this repo, not the product's reviewer agents.
- Out: R19 — a scope rule, not a behaviour; it is met by the R19 Non-goal list above.
- Out: R20 — a process decision (one spec, one plan); nothing to test.
- Out: R25 — a server-log-only fallback with nothing user-visible to test; recorded in Module
  Interactions (eval runner → skills).

## User Stories
- US-1 As a workspace owner, I want to turn a finding I accepted or dismissed into an eval case from
  its card, reviewing the expectation first, so that my judgments become regression data. (from R1,
  R2, R3, R8, R17)
- US-2 As a workspace owner, I want a dismissed finding to become a draft I confirm, so that a
  dismissal made for another reason (not worth it, duplicate) doesn't silently become a "must not
  flag" rule. (from R2)
- US-3 As a workspace owner, I want to see and edit an agent's eval cases and their expectations, so
  that the dataset stays correct. (from R3, R10)
- US-4 As a workspace owner, I want to run an agent on its whole dataset and see recall, precision,
  grounding pass rate and invalid citations, so that I know how good the current configuration is.
  (from R4, R5, R9, R13, R18)
- US-5 As a workspace owner, I want each run to keep the cases and the configuration it used and to
  show model, prompt version, dataset version and cost, so that I can trust and reproduce a number.
  (from R4, R7)
- US-6 As a workspace owner, I want a run history and a side-by-side comparison of two runs, so that I
  can tell whether a change helped. (from R6, R10)
- US-7 As a workspace owner, I want an Eval Dashboard in the sidebar with recent runs of every agent
  and their status, so that I see what is running and what regressed. (from R11)
- US-8 As the course mentor, I want a sensitivity test, at least 8 curated cases and a
  `pnpm verify:l06` that needs no model, so that I can check the pipeline measures something real.
  (from R12, R14, R15, R16)

## Acceptance Criteria (EARS)
Turning a finding into a case
- AC-1 ПОКИ a finding is accepted or dismissed and its review belongs to an agent, the `FindingCard`
  повинна (shall) show a **Turn into eval case** button in its expanded actions; for a finding that
  is neither, or whose review has no agent, it повинна (shall) not show it. (covers R1, US-1) —
  Verify: component: accepted, dismissed, open and agent-less findings.
- AC-2 КОЛИ the user clicks **Turn into eval case**, the `FindingCard` повинна (shall) open a review
  dialog prefilled with the expectation kind (`must_find` for an accepted finding, `must_not_flag` for
  a dismissed one), file, start line, end line, title and severity of the finding, and the name of the
  case it will join — the agent's existing case for this PR at its current head commit, or a new one
  with an editable name — and save nothing until the user clicks Save. (covers R1, R2, R3, R17, US-1)
  — Verify: component: dialog fields prefilled; no request before Save.
- AC-3 КОЛИ the user saves the dialog and the agent has no case for this PR at its current head
  commit, the eval-case route повинна (shall) create a case that stores the agent, the source PR and
  head commit, the PR's unified diff and description as they are at that moment, and the expectation
  with its source finding id. (covers R1, R8, R17, US-1) — Verify: integration: one `eval_cases` row
  with diff text and one expectation linked to the finding.
- AC-4 КОЛИ the user saves the dialog and the agent already has a case for this PR at its current head
  commit, the eval-case route повинна (shall) add the expectation to that case and leave its diff
  snapshot unchanged. (covers R17, US-1) — Verify: integration: two findings of one PR → one case,
  two expectations.
- AC-5 КОЛИ a `must_find` expectation is saved from the dialog, the eval-case route повинна (shall)
  store it as confirmed; КОЛИ a `must_not_flag` expectation is saved, it повинна (shall) store it as
  a draft. (covers R2, R21, US-2) — Verify: integration.
- AC-6 КОЛИ the user clicks **Confirm** on a draft expectation in the Evals tab, the eval-case route
  повинна (shall) mark it confirmed and raise the agent's dataset version. (covers R2, R21, US-2) —
  Verify: integration + component.
- AC-7 ЯКЩО the finding was already turned into an expectation, ТОДІ the eval-case route повинна
  (shall) reply 409 with the name of the case that holds it, and the dialog повинна (shall) show that
  name instead of a second Save. (covers R1, US-1) — Verify: integration + component.
- AC-8 ЯКЩО a saved expectation's file is not in the case's diff snapshot, or start line > end line,
  or — for a kind other than `secret_leak`, `lethal_trifecta`, `phantom` and `hook` — its line range
  lies outside every hunk of that file, ТОДІ the eval-case route повинна (shall) reply 422 with the
  reason and store nothing, and the dialog повинна (shall) show the reason next to the line fields.
  (covers R3, R9, R24, US-1) — Verify: integration: file not in diff, range outside hunks, start >
  end, and a `secret_leak` with lines outside hunks accepted.
- AC-8a ЯКЩО the PR's unified diff is larger than the snapshot cap of NFR-4, ТОДІ the eval-case route
  повинна (shall) reply 413 with the cap in the message and store nothing. (covers R8, US-1) —
  Verify: integration: oversized `pr_files` patch → 413.

The dataset (Evals tab)
- AC-9 КОЛИ the user opens an agent's **Evals** tab, the `AgentEditor` повинна (shall) list the
  agent's cases with their name, source PR, the count of confirmed `must_find` and `must_not_flag`
  expectations, a **Draft** label when a draft expectation exists, and the dataset version; with no
  cases it повинна (shall) show the `evalsTab.emptyCases` text. (covers R10, US-3) — Verify: component.
- AC-10 КОЛИ the user opens a case, the Evals tab повинна (shall) show the read-only diff snapshot as
  text and every expectation with its kind, file, line range, title, status and source finding, and
  let the user edit the case name and each expectation's kind, file, line range and title, delete an
  expectation, or delete the case. (covers R3, R10, US-3) — Verify: component + integration.
- AC-11 КОЛИ a case or one of its expectations is created, edited, confirmed or deleted, the eval
  routes повинна (shall) raise the agent's dataset version by one. (covers R7, US-5) — Verify:
  integration: version before/after each change.
- AC-12 The case-name field повинна (shall) reject an empty name and a name already used by another
  case of the same agent. (covers R3, US-3) — Verify: integration (409 / 422) + component. **[P]**

Running
- AC-13 КОЛИ `POST /agents/:id/eval-runs` is called for an agent of the workspace, the eval-run route
  повинна (shall) store a queued run holding: a copy of every case that has at least one confirmed
  expectation (diff, description, confirmed expectations), the dataset version and a content hash of
  that copy, the agent's version number and full configuration (provider, model, system prompt,
  strategy, skill links with versions), and reply 202 with the run before any model call; draft
  expectations are left out. (covers R4, R7, R8, R21, US-5) — Verify: integration: run row with snapshot + config; reply precedes the stub LLM call.
- AC-14 КОЛИ a queued eval run starts, the eval runner повинна (shall) review each snapshot case once
  with the run's configuration through the same engine as a PR review (prompt assembly, structured
  output, grounding gate) and store per case the kept findings, the dropped (ungrounded) findings, the
  case metrics, its cost and duration. (covers R4, R5, US-4) — Verify: integration with a stub LLM.
- AC-15 The eval runner повинна (shall) build each case's prompt only from the run's system prompt,
  the agent's enabled skills in link order, the case's diff snapshot and its PR description, with no
  repo map, callers, project context, memory or intent. **[P]** (covers R4, US-5) — Verify: unit:
  assembled prompt of a case has no repo-map / context / intent sections.
- AC-16 ПОКИ an eval run is queued or running, the eval runner повинна (shall) read cases only from the
  run's snapshot, so that creating, editing, confirming or deleting a case changes neither that run's
  cases nor its results. (covers R4, R14, US-5) — Verify: unit (in `verify:l06`): edit and delete a
  case while the stub LLM call of the run is pending → results use the snapshot.
- AC-17 An eval run повинна (shall) create no `reviews`, `findings` or `agent_runs` rows and change no
  PR's reviewed state. (covers R4, US-4) — Verify: integration: row counts unchanged.
- AC-18 ЯКЩО `POST /agents/:id/eval-runs` is called while that agent has a queued or running eval run,
  ТОДІ the route повинна (shall) reply 409 and start nothing. (covers R4, US-4) — Verify: integration.
- AC-19 ЯКЩО the agent has no case with a confirmed expectation, ТОДІ `POST /agents/:id/eval-runs`
  повинна (shall) reply 422 and the Evals tab повинна (shall) disable **Run eval** with the reason.
  (covers R4, US-4) — Verify: integration + component.
- AC-20 ЯКЩО a case's model call fails or its output fails the engine's schema, ТОДІ the eval runner
  повинна (shall) record that case as `error` with the reason and continue with the next case.
  (covers R4, US-4) — Verify: integration: stub throws on case 2 of 3.
- AC-20a КОЛИ the last case of a run is processed, the eval runner повинна (shall) end the run `done`
  with metrics over the scored cases and the count of errored cases when at least one case was
  scored, and `failed` with the first case error as the reason when none was. (covers R4, R22, US-4)
  — Verify: integration: 1 of 3 errored → `done`, errored 1; 3 of 3 → `failed`.
- AC-21 ЯКЩО the agent's provider cannot be resolved (no API key), ТОДІ the eval runner повинна
  (shall) end the run `failed` with that reason and no case results. (covers R4, US-4) — Verify:
  integration.

Scoring (pure, no LLM)
- AC-22 The scorer повинна (shall) count a `must_find` expectation as matched when at least one kept
  finding of its case has exactly the same file path and a line range `[start, end]` that overlaps the
  expectation's `[start, end]` (inclusive ends). (covers R9, R14, US-4) — Verify: unit (in
  `verify:l06`): same file + overlap → match; touching ranges (end = start) → match; other file or
  disjoint range → no match.
- AC-23 The scorer повинна (shall) count a `must_not_flag` expectation as hit when at least one kept
  finding of its case matches it by the rule of AC-22. (covers R9, R14, US-4) — Verify: unit.
- AC-24 The scorer повинна (shall) compute, over all scored cases of a run: recall = matched
  `must_find` ÷ all `must_find`; precision = matched `must_find` ÷ (matched `must_find` + hit
  `must_not_flag`); grounding pass rate = kept ÷ (kept + dropped) findings; invalid citations =
  dropped findings; passed cases = cases with every `must_find` matched and no `must_not_flag` hit.
  A metric whose denominator is 0 повинна (shall) be `null`, shown as "—". (covers R5, R9, R18, US-4)
  — Verify: unit: table of cases incl. a `must_not_flag` hit lowering precision and zero denominators.
- AC-25 The scorer повинна (shall) ignore kept findings that match no expectation in every metric.
  (covers R18, US-4) — Verify: unit: an extra unlabelled finding changes no metric.
- AC-26 The scorer повинна (shall) be a pure function of the snapshot expectations and the stored
  findings, with no LLM provider, network or database access. (covers R9, R13, R14, US-4) — Verify:
  unit (in `verify:l06`): scoring runs with no provider; a provider stub that throws is never called.

Results, history, compare, dashboard
- AC-27 КОЛИ an eval run of the agent exists, the Evals tab повинна (shall) show the run history newest
  first, each row with ran-at, status, model, agent version (prompt version), dataset version,
  recall, precision, grounding pass rate, invalid citations, passed cases `X/N`, errored cases when
  more than 0, and cost (`—` when unknown). (covers R5, R6, R7, R10, R22, US-4, US-5, US-6) —
  Verify: component.
- AC-28 КОЛИ the user selects exactly two runs of the agent and clicks **Compare**, the Evals tab
  повинна (shall) show both runs side by side with model, agent version, dataset version, cost, and
  each metric with its change from the older to the newer run; КОЛИ the two runs have different
  dataset versions, it повинна (shall) state that the datasets differ. (covers R6, R10, US-6) —
  Verify: component.
- AC-29 ПОКИ an eval run shown on the Evals tab or the Eval Dashboard is queued or running, that page
  повинна (shall) refresh its status at least every 5 s until it is `done` or `failed`. **[P]**
  (covers R11, US-7) — Verify: component with fake timers.
- AC-30 The sidebar повинна (shall) show an **Eval Dashboard** entry in the Skills Lab group that opens
  `/eval`. (covers R11, US-7) — Verify: component.
- AC-31 КОЛИ the user opens `/eval`, the Eval Dashboard повинна (shall) list the 20 most recent eval
  runs of the workspace across all agents, newest first, each with agent name, ran-at, status as text
  (not colour alone), model, agent version, dataset version, recall, precision, grounding pass rate,
  passed cases and cost, and a link to that agent's Evals tab; with no runs it повинна (shall) show
  the `dashboard.noRuns` text. (covers R7, R11, US-7) — Verify: component + integration (route).

Dataset, sensitivity, verification
- AC-32 КОЛИ `pnpm db:seed` runs, the seed повинна (shall) ensure the seeded Security Reviewer has at
  least 8 curated cases with confirmed expectations — at least 5 with a `must_find` and at least 3
  with only `must_not_flag` (clean diffs) — and leave existing cases untouched on a re-run. **[P]**
  (covers R15, US-8) — Verify: integration: seed twice → ≥ 8 cases, no duplicates.
- AC-33 КОЛИ the sensitivity test runs three eval runs of one agent on the same dataset version —
  baseline prompt, modified prompt, deliberately bad prompt — the recorded results повинна (shall)
  show the bad prompt's recall or precision at least 0.20 below the baseline's, and the three runs'
  metrics, models, agent versions and costs are written into the spec's result notes. (covers R12,
  R23, US-8) — Verify: manual: three real runs, table in the PR.
- AC-34 КОЛИ `cd server && pnpm verify:l06` runs without provider keys, network or Docker, the command
  повинна (shall) pass, running the tests of AC-16, AC-22–AC-26 and AC-35, and skip the integration
  test of AC-36 with a visible skip reason. (covers R14, R16, US-8) — Verify: script run with an empty
  env.
- AC-35 The server and client copies of the eval Zod contracts повинна (shall) be identical, checked by
  a test in `verify:l06` that fails on any difference. (covers R8, R14, US-8) — Verify: unit: test
  fails after a one-character edit in one copy.
- AC-36 ДЕ Docker is available, the eval integration test повинна (shall) apply all migrations to a
  fresh database and get a 2xx from each eval route. (covers R8, R14, US-8) — Verify: integration
  (`*.it.test.ts`, Testcontainers).
- AC-37 The PR description повинна (shall) state what `pnpm verify:l06` checks. (covers R16, US-8) —
  Verify: manual.

The limitations of the scoring rule (R9) are listed under Non-functional Requirements → Scoring
limitations.

## Edge Cases
- EC-1 Finding neither accepted nor dismissed, or review without an agent → no button (AC-1).
- EC-2 Same finding turned into a case twice (two tabs, double click) → 409, dialog names the case
  (AC-7).
- EC-3 Finding accepted, turned into a case, then un-accepted or dismissed → the expectation is
  unchanged; it is a snapshot, not a live link (AC-3, AC-10).
- EC-4 The PR received new commits after an earlier case was made → a new case for the new head
  commit; the old case keeps its diff (AC-2, AC-3, AC-4). **[P]**
- EC-5 The finding came from a review of an older commit, so its lines don't fit the current diff →
  422 with the reason; the user corrects the lines in the dialog (AC-8).
- EC-6 A finding of a full-file kind (`secret_leak`, `lethal_trifecta`, `phantom`, `hook`) whose lines
  lie outside the hunks → accepted, since only its file must be in the diff (AC-8).
- EC-6a Case with only draft expectations → left out of the run snapshot until confirmed (AC-13).
- EC-7 PR later deleted from the workspace, or the source finding deleted → the case keeps its diff,
  description and expectations; the source link shows "deleted" (AC-3, AC-10).
- EC-8 Agent deleted → its cases and runs are deleted with it (AC-9).
- EC-9 Case edited or deleted while a run is running → that run is unaffected (AC-16).
- EC-10 Second Run eval while one is queued/running (two tabs) → 409 (AC-18).
- EC-11 Agent has only draft expectations or no cases → Run eval disabled, 422 (AC-19).
- EC-12 A case's model call times out or returns invalid JSON → case `error`, run continues and ends
  `done` with the errored count, or `failed` if no case scored (AC-20, AC-20a).
- EC-13 No API key for the agent's provider → run `failed` with the reason (AC-21).
- EC-14 Server restarts during a run → on boot, a `running` eval run is marked `failed` with reason
  "interrupted", like `agent_runs` today. **[P]** (AC-21)
- EC-15 Every case in a run has no `must_find` (only clean diffs) → recall `null` "—" (AC-24).
- EC-16 The model returns no findings at all → grounding pass rate `null`, invalid citations 0
  (AC-24).
- EC-17 Compare two runs with different dataset versions → notice that datasets differ (AC-28).
- EC-18 Model price unknown → cost `null`, shown "—"; a run's cost is `null` if any case cost is
  unknown (AC-27).
- EC-19 Diff snapshot larger than the cap → conversion refused with 413 and the cap in the message
  (AC-8a).
- EC-20 Long case names and paths → truncated with the full text in a tooltip (AC-9, AC-31).

## Non-functional Requirements
- NFR-1 Cost: an eval run makes at most one model call per snapshot case for a single-pass agent
  (one per changed file for a map-reduce agent) and none for scoring; the Run eval button shows the
  number of cases it will run (`dashboard.runEval` "Run eval ({count})").
- NFR-2 Cost: at most 50 cases go into one run's snapshot; above that the route replies 422 with the
  count. **[P]**
- NFR-3 Performance: `pnpm verify:l06` finishes in ≤ 60 s on the dev machine with no Docker. **[P]**
- NFR-4 Security: a case's diff snapshot is capped at 256 KB of text and the PR description at the
  engine's existing truncation; above the diff cap conversion is refused. **[P]**
- NFR-5 Security: every eval route is scoped to the caller's workspace; a case, run or agent of
  another workspace returns 404.
- NFR-6 Accessibility: run status and case pass/fail are shown as text labels, never by colour alone;
  the Turn-into-eval-case button and the dialog are keyboard reachable, with focus moving into the
  dialog on open and back to the button on close.
- NFR-7 Reproducibility: a run's stored snapshot and configuration are enough to re-score it without
  reading any other table.

### Scoring limitations (R9)
The same-file + overlapping-range rule is cheap and deterministic, and it is wrong in known ways:
1. **Location, not meaning.** A finding at the right lines about a different problem counts as a
   match; category, severity and title are not compared.
2. **Wide ranges match by luck.** A finding spanning a whole hunk overlaps many expectations; one
   finding can match several expectations, inflating recall.
3. **Unlabelled findings are invisible** (R18). A new false positive at a location nobody labelled
   doesn't lower precision; precision only falls on a known `must_not_flag`.
4. **Off-by-a-few lines misses.** A correct finding cited one line outside the expected range is a
   miss; there is no tolerance window.
5. **Exact paths.** A renamed or moved file never matches.
6. **Reduced context.** Eval runs leave out repo map, callers, project context and intent (AC-15), so
   scores can differ from what the same agent does on a live PR.
7. **Non-determinism.** The same configuration can score differently across runs; a small delta on a
   small dataset (8 cases) is noise, not a regression.
8. **Dismissed ≠ wrong.** A dismissal can mean "not worth it"; that is why `must_not_flag` starts as a
   draft (R2).

## Module Interactions
```mermaid
sequenceDiagram
  participant FC as client FindingCard
  participant ET as client Evals tab / Eval Dashboard
  participant API as server eval routes
  participant DB as Postgres (eval_cases, eval_runs, eval_run_results)
  participant RUN as server eval runner (background)
  participant CORE as reviewer-core engine
  participant LLM as LLM provider

  FC->>API: save reviewed expectation for finding
  API->>DB: read finding → review → agent, PR, diff (pr_files / git)
  API->>DB: create or extend case (diff snapshot), dataset version +1
  API-->>FC: case + expectation | 409 | 413 | 422
  ET->>API: POST /agents/:id/eval-runs
  API->>DB: insert queued run (case snapshot + agent config)
  API-->>ET: 202 run
  API-)RUN: start run (not awaited)
  loop each snapshot case
    RUN->>CORE: review(diff snapshot, run config, skills)
    CORE->>LLM: structured call
    LLM-->>CORE: findings
    CORE-->>RUN: kept + dropped findings, cost
    RUN->>RUN: score (pure)
    RUN->>DB: case result
  end
  RUN->>DB: run metrics, status done | failed
  ET->>API: poll run status / history / dashboard
  API-->>ET: runs with metrics
```

| Producer → consumer | Channel | Sync / background | On failure |
|---|---|---|---|
| client FindingCard → server | eval-case route (save reviewed expectation; draft prefill comes from the finding already loaded), contract in both shared copies | sync | 409 / 413 / 422 / 404 shown in the dialog; nothing stored |
| server eval routes → DB | `eval_cases` (+ expectations), workspace-scoped | sync | 500 envelope via `AppError` |
| client Evals tab → server | case list / edit / confirm / delete routes, `POST /agents/:id/eval-runs`, run list and run detail | sync | error text in the tab; run button re-enabled |
| server → eval runner | in-process background start after the 202, like `POST /pulls/:id/review` | background | run `failed` with reason (AC-21, EC-14) |
| eval runner → reviewer-core | `reviewPullRequest` (existing public API), injected `LLMProvider` | background | case `error` (AC-20) |
| eval runner → skills | the agent's enabled skills, as the review executor resolves them | background | lookup failure → no skills; a server warning is logged (not shown in the run or case result) |
| client Eval Dashboard → server | workspace recent-runs route (limit 20) | sync, polled while a run is active | error text on the page |
| `verify:l06` → server + client shared copies | test reads both contract files | sync (test) | test fails |

## Inputs (Provenance)
| Input | Source | Tag |
|---|---|---|
| Finding file, lines, title, severity, accepted/dismissed state | `findings` | `[reused: L02 findings, accept/dismiss]` |
| Finding's agent and PR | `reviews.agent_id`, `reviews.pr_id` | `[reused: M1 reviews]` |
| PR unified diff at conversion | `git diff` / `pr_files` patches (`loadDiff`) | `[deterministic: git, DB]` |
| PR description and head commit | `pull_requests` | `[deterministic: GitHub API, stored]` |
| Expectation edits, case name, confirmation | the dialog and Evals tab | `[deterministic: user input]` |
| Agent configuration and version | `agents`, `agent_versions` | `[reused: M2 agent versions]` |
| Enabled skills of the agent | skills resolver | `[reused: M2-skills]` |
| Review per case (prompt → model → grounding) | `reviewer-core` `reviewPullRequest` | `[new: 1 LLM call per case per eval run]` (single-pass; map-reduce = 1 per changed file) |
| Kept / dropped findings, grounding count | grounding gate inside the engine | `[reused: grounding gate]` |
| Cost per case | engine `costUsd` (OpenRouter-reported or PriceBook) | `[reused: M1-cost-badge]` |
| Metrics | scorer over snapshot + stored findings | `[deterministic: code]` |
| Dataset version, snapshot hash | eval tables | `[deterministic: DB]` |
| 8 curated seed cases | `pnpm db:seed` fixtures | `[deterministic: seed]` |

Pays for: 1 new LLM call per case per eval run (one per changed file for a map-reduce agent); the
sensitivity test is 3 runs × 8 cases = 24 calls. Conversion, scoring, history, compare and the
dashboard make none; the rest is reused or deterministic.

## Untrusted Inputs
| Source | Enters at | Mitigation |
|---|---|---|
| PR diff and description (GitHub) | case snapshot → eval prompt; Evals tab diff view | prompt: the engine's existing `wrapUntrusted` + `INJECTION_GUARD`; size-capped before storing (NFR-4); UI: rendered as text, never HTML |
| Finding title / rationale (earlier LLM output) | prefilled expectation title; Evals tab | rendered as text; title length-capped; never used as a path or query |
| Model output during an eval run | per-case findings | parsed by the engine's zod schema; failure → case `error` (AC-20); grounding gate drops invalid citations |
| User-edited expectation (file, lines, title, name) | eval-case routes | zod-validated route schema; file compared as a string with the snapshot's paths, never opened as a filesystem path; SQL via Drizzle parameters |
| Text inside the design screenshots | this spec | treated as data; the extras it shows are Non-goals (R19) |

## Design Gaps & UX Proposals
- G-1 The designs show no review dialog for **Turn into eval case** — only the full "Eval case" editor
  with a hand-written diff. Proposal: a smaller dialog with the prefilled expectation and the target
  case name (AC-2), since R19 rules out the full editor. **[P]**
- G-2 The designs show no draft state for `must_not_flag`. Proposal: a **Draft** label on the case row
  and a **Confirm** action per draft expectation in the case view (AC-6, AC-9). Confirming in the
  Evals tab was decided by the owner (R21); the label wording stays a proposal. **[P]**
- G-3 The designs' metric is "citation accuracy"; the brief says "grounding pass rate" plus "invalid
  citations". Proposal: label it **Grounding** with the invalid-citation count next to it, and reuse
  `metrics.citationAccuracy` only if the owner prefers the design's word. **[P]**
- G-4 The designs show no run status (only finished runs). Proposal: a status label (queued / running /
  done / failed) per row, with the failure reason on hover (AC-27, AC-31). **[P]**
- G-5 The designs' version column shows one "v7". Proposal: show agent version and dataset version as
  two columns, since R7 asks for both. **[P]**
- G-6 A per-case "which cases flipped" list in Compare would explain a metric change, but R19 limits
  the UI to the brief; left out. **[P]**
- G-7 After a conversion the user can't jump to the case. Proposal: the saved-state of the dialog links
  to the agent's Evals tab (inline link, since `useToast` takes plain text — client INSIGHTS
  2026-11-25). **[P]**

## [NEEDS CLARIFICATION]
None. Answered 2026-12-10: Q-1 draft confirmed later in the Evals tab (R21) · Q-2 partial errors →
`done` with errored count (R22) · Q-3 "noticeably" = ≥ 0.20 drop (R23) · Q-4 full-file kinds need
only the file in the diff (R24).
