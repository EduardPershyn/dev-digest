# Multi-Agent Review — pick agents, group their findings, compare them live
- **Spec ID:** SPEC-04 · **Status:** done
- **Supersedes:** none (the `multi_agent_runs` table and the `MultiAgentRun` / `AgentColumn` /
  `Conflict` contracts in `contracts/observability.ts` are template scaffolds no spec decided; the
  "Run all / one agent" items of `RunReviewDropdown` predate specs)
- **Milestone:** M7 · **Packages:** server, client (+ both `@devdigest/shared` copies); reuses
  `reviewer-core` unchanged
- **Owner:** Eduard Pershyn · **Branch:** `feature/multi-agents-start`
- **Plan:** [multi-agent-review.plan.md](multi-agent-review.plan.md) (written by implementation-planner once the Specification is approved)

File name: the owner's (`specs/multi-agent-review.md`), not the `M7-<slug>.md` milestone form.

# Specification
<!-- Written by spec-creator. Rules: .claude/skills/spec-creator/reference.md -->

## Problem & Motivation
A workspace owner can already run several reviewer agents on a PR ("Run all enabled agents"), but
the result is a pile of separate reviews. When three agents find the same bug, the owner reads three
near-identical findings and, after a few PRs, stops trusting the tool. Nothing shows where the
agents agree or disagree, and a run of several agents is a multi-minute wait with no per-agent
progress in one place. Later features need to know *who* found each finding: Export to CI ingests
that attribution, and per-agent statistics are built on it.

About half of the mechanics exist. `POST /pulls/:id/review` fans one request out to several agent
runs under one `batch_id`, prepares the diff and intent once, and isolates per-agent failures
(`server/src/modules/reviews/run-executor.ts`). Every run streams over SSE with a replay buffer
(`RunBus`), stores its trace in `run_traces`, and is shown by `RunTraceDrawer` / `LiveLogStream`.
Findings belong to a review that carries `agent_id` and `run_id`. Accept / Dismiss and "Turn into
eval case" (SPEC-03) exist on `FindingCard`. Missing: choosing a set of agents, a parent run,
finding grouping, the disagreement view and the results page. One gap in the "reuse" part:
`executeRuns` runs the agents **one after another** today; the owner chose to make it concurrent
(R8).

Each requirement, story and criterion is marked **[build]** (new) or **[reuse]** (exists; called,
wired or moved, not rewritten).

## Requirements
From the owner's brief (2026-12-15, M7 "Multi-Agent Review"; designs: 5 screenshots in the brief —
PR-page picker, Configure Run empty and filled, results in Columns and in Tabs).
- R1 **[build]** An agent picker, "Pick agents to run", on the PR page, replacing the "one or all"
  options of `RunReviewDropdown`.
- R2 **[build]** A Multi-Agent Review → Configure Run page: pull-request selection, agent
  checkboxes, time and cost estimates based on previous runs, and a "Run multi-agent review (N)"
  button.
- R3 **[build]** Run grouping: the `multi_agent_runs` table (today a scaffold) groups `agent_runs`
  under one parent run.
- R4 **[build]** Finding grouping with the existing heuristic (same file, overlapping line ranges,
  similar meaning). The original findings and their attribution are preserved.
  *2026-12-15 (Q-2):* "similar meaning" = same category, or ≥ 50 % overlap of the normalized title
  words. *(Q-3):* the "Where agents disagree" list with the toggle off is the grouped view; a
  grouped finding in a column or tab carries a "+N agents" chip.
- R5 **[build]** A "Where agents disagree" section: for a code location, each agent's conclusion,
  including "did not flag", with a "Show only conflicts" toggle.
- R6 **[build]** A results page, **Columns** mode: one column per agent with status and cost, live
  status updates and a "View trace" link.
- R7 **[build]** A results page, **Tabs + detail** mode: a tab per agent; the finding detail shows
  confidence and the suggested fix, with Accept / Dismiss / Learn / Turn into eval case buttons.
  *2026-12-15 (Q-4):* Learn is shown disabled ("Available with Memory") until the Memory feature.
- R8 **[reuse]** Execution goes through `POST /pulls/:id/review` and `run-executor` (do not
  rewrite): the UI only passes the selected set of agents; the diff and intent are prepared once;
  one agent's failure does not cancel the others. The brief calls this execution "parallel".
  *2026-12-15 (Q-1):* the agents of one call run concurrently inside the existing `executeRuns` —
  the one change allowed in the reused executor.
- R9 **[reuse]** `LiveLogStream`, `RunTraceDrawer`, the SSE stream with its replay buffer, and the
  `run_traces` table (do not rewrite).
- R10 **[reuse]** The Compose Review drawer stays untouched: it publishes reviews and is not part of
  this feature.
- R11 Scope: the PR page, Multi-Agent Review, the multi-run service and its new files. `ci/` and
  `agent-runner/` are not modified.
- R12 Acceptance: similar findings are grouped, and their authors and original text stay reachable.
- R13 Acceptance: each agent's status updates while the run is in progress.
- R14 Acceptance: one agent's failure does not cancel the others.
- R15 Acceptance: the trace explains token usage, cost and the grounding gate's decisions.
- R16 Benchmark: run the same PR with one agent and then with three; record the actual numbers,
  without forcing them to match "3×".
- R17 Merge order: this feature merges first, because it adds the finding attribution the Export
  to CI ingest reads. Shared files (navigation) are listed separately.
- R18 Verification: `pnpm typecheck`, the module tests, and the relevant evals from L06.
- R19 Each item is marked **build** or **reuse**.
- R20 **[reuse]** *(2026-12-15, owner)* On the results page each agent's logs can be viewed: "View
  trace" opens the same `RunTraceDrawer` the PR page uses under Agent runs (Configuration, Stats,
  Prompt assembly, Tool calls, Raw output, Findings, Live log, "Copy raw output"), reused, not
  rebuilt.
- R21 *(2026-12-15, owner)* Keep the implementation simple: no machinery the requirements above do
  not need, while still implementing them properly. Applied as the [Simplicity
  decisions](#simplicity-decisions) below.

## Simplicity decisions
How R21 shapes the feature. Each one removes a piece of machinery; none drops a requirement.
- S-1 **The parent run id is the existing batch id.** `runReview` already gives every agent run of
  one call the same `agent_runs.batch_id`. The parent `multi_agent_runs` row is created with that
  value as its id. No new column on `agent_runs`, no migration (the table exists). Attribution is
  the persisted chain finding → review (`agent_id`, `run_id`) → `agent_runs.batch_id` =
  `multi_agent_runs.id`.
- S-2 **Every call creates its parent.** Whatever the request form (`agentIds`, `agentId`, `all`),
  the route creates the parent row, so there is one code path and the 1-agent and 3-agent
  benchmark runs are the same kind of object. The response only gains a `multi_agent_run_id`
  field; older callers (the MCP server) ignore it.
- S-3 **Concurrency without a queue.** `executeRuns` starts all its agents' reviews at once and
  waits for all to settle. No concurrency limit: a workspace has a handful of agents, and the route
  is already limited to 10 calls a minute.
- S-4 **One new read for the results page**, by multi-agent run id: every agent run with its
  status and review, the full findings, and the finding groups. Groups and the conflict flag are
  computed on each read by one pure function; nothing about groups is stored. No "latest run per
  PR" read.
- S-5 **Live status by polling that read** every 2 s while any agent is running, stopping when all
  are finished. No SSE wiring per column. Reloads and server restarts need no extra handling,
  because the page always shows the stored status. SSE stays where it already works: the drawer's
  Live log.
- S-6 **Estimates from one aggregate query**: for each agent, the mean duration and mean cost of
  its `done` runs with its current model. No window, no per-PR estimate.
- S-7 **Move, don't copy, the PR-page components.** `RunTraceDrawer`, `FindingCard` and
  `EvalCaseDialog` move from the PR route's `_components/` to a shared place (client rule [S4, S5]
  forbids importing another route's `_components`). The PR page keeps its behaviour. The only
  addition is an optional disabled Learn button on `FindingCard`, used by the results page.
- S-8 **One place for live progress.** Both entry points (PR-page picker and Configure Run) start
  the run and open its results page. The PR page gets no second live view.
- S-9 **Groups drive both grouped views.** The disagreement rows and the "+N agents" chips are
  drawn from the same groups. "Show only conflicts" is a client-side filter. A chip names the
  other agents; their original text is in their own column or tab, and their original title is in
  the disagreement row.
- S-10 **Cut:** view mode kept in the URL, "Configure run" prefill, per-agent colours and icons,
  a "deleted agent" label, a performance budget for grouping, an MCP tool, cancel-all. Each can be
  added later without changing what this spec builds.

## Goals / Non-goals
- Goal: the owner picks agents for a PR from the PR page or the Configure Run page, sees each
  agent's status update while it runs, and reads one grouped, attributed set of findings, with the
  disagreements made explicit.
- Goal: every finding of a multi-agent run is attributable to its agent, agent run and parent run,
  for Export to CI and later statistics.
- Non-goal: "Reply to author" (shown in the Tabs design) — not in the brief; publishing replies
  belongs to the Compose Review drawer (R10).
- Non-goal: a reason for "did not flag" written by the model ("Not a security concern" in the
  design) — no producer exists; it would add an LLM call per agent per location.
- Non-goal: the Memory, Agent Performance and CI Runs screens in the design's sidebar — separate
  M7/M8 features; only the Multi-Agent Review entry is added.
- Non-goal: running agents in git worktrees ("fan-out via worktrees" in the design) — runs use the
  existing diff-based executor; the header says "parallel".
- Non-goal: everything listed in S-10 — not needed to meet R1–R20 (R21).
- Out: R19 — met by this document itself (the **[build]**/**[reuse]** tags); it describes no system
  behaviour.
- Out: R21 — a constraint on the design, met by the Simplicity decisions; it describes no system
  behaviour.

## User Stories
- US-1 **[build]** As a reviewer on the PR page, I want to tick the agents to run in the Run Review
  menu, so that I start exactly the set I need in one click. (from R1)
- US-2 **[build]** As a reviewer, I want a Configure Run page where I pick a PR and agents and see
  the expected time and cost before starting, so that I don't start an expensive run blindly.
  (from R2)
- US-3 **[build]** As a reviewer, I want one multi-agent run to group its agent runs, so that I can
  reopen and share exactly that run later. (from R3)
- US-4 **[reuse]** As a reviewer, I want the agents to share one diff and one intent, run at the
  same time and fail independently, so that one broken provider key doesn't cost me the other
  agents' work. (from R8, R14)
- US-5 **[build]** As a reviewer, I want findings that several agents raised about the same code
  grouped, with who raised them and their original text reachable, so that I read the issue once
  and still know who found it. (from R4, R12)
- US-6 **[build]** As a reviewer, I want to see, per code location, what each agent concluded,
  including "did not flag", and to filter to the conflicts. (from R5)
- US-7 **[build]** As a reviewer, I want one column per agent with its status, time, cost and
  findings, updating while the run goes on. (from R6, R13)
- US-8 **[build]** As a reviewer, I want a tab per agent with full finding details and the finding
  actions, so that I can act on each finding where I read it. (from R7)
- US-9 **[reuse]** As a reviewer, I want "View trace" to open the trace drawer I know from the PR
  page for that agent's run, so that I see its configuration, prompt, tokens, cost, grounding
  decisions, raw output and log. (from R9, R15, R20)
- US-10 As the owner, I want measured 1-agent vs 3-agent numbers and a list of the shared files, so
  that I can judge the cost of fan-out and merge this before Export to CI. (from R16, R17)

## Acceptance Criteria (EARS)

### PR-page picker (R1)
- AC-1 **[build]** КОЛИ the user opens the Run Review menu on the PR page, the menu повинна (shall)
  show "Pick agents to run" with one checkbox per workspace agent, enabled agents pre-checked, each
  with its time estimate (AC-7), plus "Clear", "Run multi-agent review (N)" and "Configure
  agents…", and no "Run all enabled agents" or single-agent item. (covers R1, US-1) — Verify:
  unit: `RunReviewDropdown` renders the checkboxes and no "Run all" item.
- AC-2 **[build]** ПОКИ no agent is checked, the picker's run button повинна (shall) be disabled; its
  label повинна (shall) always carry the number of checked agents. (covers R1, US-1) — Verify: unit:
  "Clear" → disabled; two checked → label ends "(2)".
- AC-3 **[build]** КОЛИ the user clicks "Run multi-agent review (N)" in the picker, the PR page
  повинна (shall) send one `POST /pulls/:id/review` with exactly the checked agent ids and open the
  results page of the returned multi-agent run. (covers R1, R8, US-1) — Verify: unit: request body
  holds the checked ids; navigation goes to the returned id.

### Configure Run page (R2)
- AC-4 **[build]** ПОКИ no pull request is selected, the Configure Run page повинна (shall) show the
  "Pick a pull request first" placeholder in place of the agent list and keep the run button
  disabled. (covers R2, US-2) — Verify: unit.
- AC-5 **[build]** КОЛИ a pull request of the active repository is selected, the Configure Run page
  повинна (shall) list every workspace agent as a card with a checkbox, its name, its description
  and its time and cost estimates, with enabled agents pre-checked and a "Select all" action.
  (covers R2, US-2) — Verify: unit: three agents (one disabled) → three cards, two checked.
- AC-6 **[build]** ЯКЩО the workspace has no agent, ТОДІ the Configure Run page повинна (shall) show
  the existing "Enable agents to run reviews" empty state with a link to Agents. (covers R2) —
  Verify: unit.
- AC-7 **[build]** The estimates of an agent повинна (shall) be the mean `duration_ms` and the mean
  `cost_usd` of its `done` runs made with its current model (S-6). (covers R2, US-2) — Verify:
  integration: fixed `agent_runs` rows → the estimates read returns their means; runs of another
  model are ignored.
- AC-8 **[build]** ЯКЩО an agent has no such run, or none with a known cost, ТОДІ its card повинна
  (shall) show "no estimate yet" for the missing value and the totals повинна (shall) be marked
  partial. (covers R2) — Verify: unit.
- AC-9 **[build]** ПОКИ at least one agent is checked, the Configure Run page повинна (shall) show
  next to the run button the estimated time as the largest checked time estimate and the estimated
  cost as the sum of the checked cost estimates. (covers R2, US-2) — Verify: unit: 8.2 s/$0.06 +
  7.4 s/$0.05 → ≈ 8.2 s · $0.11.
- AC-10 **[build]** КОЛИ the user clicks the run button with a pull request and at least one agent
  selected, the Configure Run page повинна (shall) send `POST /pulls/:id/review` with the checked
  agent ids and open the results page of the returned multi-agent run. (covers R2, R8, US-2) —
  Verify: unit.
- AC-11 **[build]** The sidebar повинна (shall) show "Multi-Agent Review" in a GLOBAL section,
  opening the Configure Run page, active on the Configure Run and results pages. (covers R2, R17) —
  Verify: unit: `activeKeyFor` and the nav entry.

### Parent run and execution (R3, R8, R14)
- AC-12 **[build]** КОЛИ `POST /pulls/:id/review` creates agent runs, the route повинна (shall)
  create one `multi_agent_runs` row for the PR whose id equals the `batch_id` of those runs, and
  return it as `multi_agent_run_id` with the run ids before any agent finishes, for every request
  form (S-1, S-2). (covers R3, R8, US-3) — Verify: integration: 3 ids → one parent row, three runs
  with `batch_id` = its id, response holds it.
- AC-13 **[reuse]** The `{agentId}` and `{all: true}` request forms повинна (shall) keep their
  current behaviour and response fields, so the MCP server's `start_review` works unchanged.
  (covers R8, R11) — Verify: existing `reviews.it.test.ts` and `mcp-fixtures.test.ts` pass.
- AC-14 **[build]** ЯКЩО `agentIds` is empty or holds an id that is not an agent of the workspace,
  ТОДІ the route повинна (shall) reject the request with a 4xx error envelope and create no row.
  (covers R8) — Verify: integration: `[]` → 400; a foreign id → 404; no rows created.
- AC-15 **[reuse]** КОЛИ a multi-agent run starts, the run executor повинна (shall) load the PR diff
  once and resolve the PR intent once for all of its agents. (covers R8, US-4) — Verify:
  integration: 3 agents → one diff load, one intent resolution.
- AC-16 **[build]** КОЛИ the shared diff and intent are ready, the run executor повинна (shall)
  start the reviews of all agents of the call at the same time, not one after another (S-3).
  (covers R8, US-4) — Verify: integration: fake LLM with a fixed delay → 3 agents finish in less
  than twice one agent's delay.
- AC-17 **[reuse]** ЯКЩО one agent's run fails (missing provider key, LLM error, invalid model
  output), ТОДІ every other agent of the same call повинна (shall) still reach its own final status
  and keep its review and findings. (covers R8, R14, US-4) — Verify: integration: the fake LLM
  throws for agent B → A and C `done` with findings, B `failed` with its error.

### Results page (R6, R7, R13)
- AC-18 **[build]** КОЛИ the results read is called with a multi-agent run id of the caller's
  workspace, the server повинна (shall) return in one response the PR number and title, every agent
  run of that parent (agent id and name, status, error, duration, tokens, cost, score, summary) with
  its findings, and the finding groups (AC-25); ЯКЩО the id is unknown or of another workspace, ТОДІ
  404. (covers R3, R6, R7, US-3) — Verify: integration.
- AC-19 **[build]** The results page повинна (shall) load the run named by the id in its URL and show
  a not-found state for a 404. (covers R3, R6, US-3) — Verify: unit.
- AC-20 **[build]** ПОКИ any agent of the run has status `running`, the results page повинна (shall)
  refresh the results read every 2 s, and stop once every agent has a final status (S-5).
  (covers R6, R13, US-7) — Verify: unit: a `running` fixture refetches; an all-`done` fixture does
  not.
- AC-21 **[build]** ДЕ the Columns mode is selected, the results page повинна (shall) show one column
  per agent run with the agent's name, status, score, duration, cost, its findings (severity,
  title, `file:line`) and "View trace", under a header with the PR, the agent count, "parallel",
  the longest agent duration and the total cost. (covers R6, US-7) — Verify: unit.
- AC-22 **[build]** ЯКЩО an agent's run failed or was cancelled, ТОДІ its column and tab повинна
  (shall) show that status as text with the stored error and keep "View trace". (covers R6, R14) —
  Verify: unit.
- AC-23 **[build]** ДЕ the Tabs mode is selected, the results page повинна (shall) show one tab per
  agent with its score, and the selected tab повинна (shall) show the agent's summary, score,
  duration, cost, "View trace" and its findings as the existing `FindingCard`s (rationale,
  confidence, suggested fix, Accept, Dismiss, Turn into eval case) plus a disabled Learn button with
  the tooltip "Available with Memory" that sends no request. (covers R7, US-8) — Verify: unit:
  expand a finding → confidence, fix, the four buttons, Learn disabled.
- AC-24 **[reuse]** КОЛИ the user clicks Accept, Dismiss or "Turn into eval case" in the Tabs mode,
  the page повинна (shall) use the existing finding action routes and `EvalCaseDialog` (SPEC-03) for
  that original finding and its agent, and show the new state. (covers R7, US-8) — Verify: unit:
  Accept → `POST /findings/:id/accept`, state shown; eval → dialog with the finding's agent id.

### Finding groups (R4, R12, R17)
- AC-25 **[build]** The grouping повинна (shall) place every finding of the run in exactly one group,
  and put findings of different agents in the same group when they cite the same file, their line
  ranges overlap (inclusive), and they share the category or at least 50 % of their normalized
  title words (lower-cased, punctuation removed, shared words ÷ words of the shorter title);
  findings of one agent are never grouped with each other. (covers R4, R12, US-5) — Verify: unit:
  table test of pairs and a single-finding group.
- AC-26 **[build]** The grouping повинна (shall) give the same groups for the same findings in any
  input order. (covers R4) — Verify: unit: shuffled input → identical groups.
- AC-27 **[build]** Each group повинна (shall) list its members by finding id, agent id and agent run
  id, and no read повинна (shall) change or delete a stored finding; the attribution chain of S-1
  повинна (shall) be persisted for every finding of the run. (covers R4, R12, R17, US-5) — Verify:
  integration: members carry the ids; `findings` rows unchanged after the read.
- AC-28 **[build]** КОЛИ a finding belongs to a group with other agents' findings, its column entry
  and its tab card повинна (shall) show a "+N agents" chip naming those agents. (covers R4, R12,
  US-5) — Verify: unit: a 2-agent group → "+1 agent" with the other name, on both findings.

### Where agents disagree (R5)
- AC-29 **[build]** The "Where agents disagree" section повинна (shall) show one row per group with
  its location (`file:line`) and title, and one take per agent of the run: the severity and
  original title of that agent's member finding; "did not flag" for a `done` agent without one;
  otherwise the agent's status ("running", "failed", "cancelled"). (covers R4, R5, R12, US-5, US-6)
  — Verify: unit: a group flagged by A only, B `done`, C `failed` → A's severity and title, B "did
  not flag", C "failed".
- AC-30 **[build]** КОЛИ "Show only conflicts" is on, the section повинна (shall) show only the groups
  that some `done` agent did not flag or whose members have different severities; КОЛИ it is off,
  every group. (covers R5, US-6) — Verify: unit: a 3-of-3 same-severity group hides when on.
- AC-31 **[build]** ЯКЩО no group is left to show, ТОДІ the section повинна (shall) show a one-line
  empty state. (covers R5) — Verify: unit.

### Trace drawer (R9, R15, R20)
- AC-32 **[reuse]** КОЛИ the user clicks "View trace" for an agent in either mode, the results page
  повинна (shall) open the same `RunTraceDrawer` component the PR page uses (moved, not copied,
  S-7) for that agent's run, titled with the agent and the PR number. (covers R6, R9, R20, US-9) —
  Verify: unit: click in each mode → the drawer with that run id.
- AC-33 **[reuse]** КОЛИ the drawer is open for a finished run, it повинна (shall) show the Trace tab
  (Configuration, Stats, Prompt assembly, Tool calls, Raw output, Findings of that agent only), the
  Live log tab with the persisted log, and "Copy raw output". (covers R20, US-9) — Verify: unit:
  trace fixture → each section title, the log lines, the copy button.
- AC-34 **[reuse]** ПОКИ the run in the drawer is running, the drawer повинна (shall) open on the Live
  log tab and stream that run's events over SSE, as on the PR page. (covers R9, R13, R20, US-9) —
  Verify: unit: running fixture → Live log tab active.
- AC-35 **[reuse]** The drawer повинна (shall) show the run's tokens in and out, its cost, its
  grounding summary ("N/M passed") and, in its log, one line per finding the grounding gate dropped
  with the reason. (covers R15, US-9) — Verify: integration: a fake review with one off-diff
  finding → trace `stats` has tokens and cost; `log` has `grounding dropped "<title>": <reason>`.

### Scope, benchmark, merge order, verification (R10, R11, R16, R17, R18)
- AC-36 **[reuse]** The change повинна (shall) not modify the Compose Review drawer nor any file under
  `ci/` or `agent-runner/` (neither exists in this repo today), and the PR page повинна (shall) behave
  as before apart from the Run Review menu (its existing tests pass after the moves of S-7).
  (covers R10, R11) — Verify: script: `git diff --name-only main...`; client suite.
- AC-37 *(manual)* The PR description повинна (shall) record, for one PR, the measured wall time
  (request → last agent finished), tokens in/out and total cost of a multi-agent run with 1 agent
  and with 3 agents, and their ratio as measured. (covers R16, US-10) — Verify: manual.
- AC-38 *(manual)* The PR description повинна (shall) state that this feature merges before Export
  to CI and list the [shared files](#shared-files-merge-before-export-to-ci). (covers R17, US-10) —
  Verify: manual.
- AC-39 The `server` and `client` packages повинна (shall) pass `pnpm typecheck` and their unit and
  integration suites, `server` повинна (shall) pass `pnpm lint:arch`, and the SPEC-03 eval runs of
  the benchmark's agents (the L06 evals) повинна (shall) show no drop in recall, precision or
  grounding pass rate. (covers R18) — Verify: script; eval runs started by the owner.

## Edge Cases
- EC-1 An agent's provider key is not configured → its column `failed` with that error; the others
  continue (AC-17, AC-22).
- EC-2 The PR diff cannot be loaded → every agent `failed` with the same reason (existing pre-work
  failure) (AC-22).
- EC-3 The server restarts mid-run → boot marks `running` runs failed; polling shows them failed and
  stops (AC-20, AC-22).
- EC-4 An agent is deleted after the run (`agent_runs.agent_id` set null) → its column is titled
  "Unknown agent"; its findings, trace and status still show (AC-18).
- EC-5 The PR is deleted → its parent rows are deleted with it (FK cascade); the results link shows
  not-found (AC-19).
- EC-6 One agent in the run → one column; every group has one take; no conflicts (AC-29, AC-30).
- EC-7 More columns than fit the width → they scroll horizontally; none is dropped (AC-21).
- EC-8 A disabled agent is checked → it runs, as single runs of disabled agents do today (AC-5).
- EC-9 A second run on the same PR while one is running → a separate parent and results page
  (AC-12). The route's 10-per-minute limit answers 429, shown as the standard error toast.
- EC-10 The PR has older reviews outside this run → the results page shows only this run's agents and
  findings (AC-18).
- EC-11 An agent has no `done` run with its current model → "no estimate yet" (AC-8).
- EC-12 Two members of a group have different severities → a conflict (AC-30).
- EC-13 The grounding gate drops every finding of an agent → 0 findings in its column; its trace log
  says why (AC-35).
- EC-14 The design shows a take for an agent that was not in the run (Architecture) → only agents of
  this run get takes (AC-29).
- EC-15 An agent run is cancelled with the existing per-run cancel → "cancelled" in its column and
  takes (AC-22, AC-29).
- EC-16 "View trace" on a failed or cancelled run → the drawer shows its minimal trace and persisted
  log with the error; "Copy raw output" is disabled (no raw output) (AC-33).
- EC-17 "View trace" just after a run finished, before its trace row is written → the drawer's
  existing "loading trace" / "no trace" note (AC-33).
- EC-18 Merged or closed PR → the picker keeps today's muted merged warning (AC-1).

## Non-functional Requirements
- NFR-1 Cost: the feature adds **0** LLM calls. A run of N agents costs N review calls (as N single
  runs do today) plus at most one shared intent call.
- NFR-2 Performance: the results page makes one request per refresh, not one per agent; refreshes
  stop when the run is finished (AC-20).
- NFR-3 Accessibility: status, severity and "did not flag" are text, not colour alone; checkboxes,
  the Columns/Tabs switch, the tabs and the "Show only conflicts" toggle work by keyboard and have
  labels.
- NFR-4 Security: agent ids in the request are checked against the caller's workspace; a
  multi-agent run is read only inside its workspace (AC-14, AC-18).

## Module Interactions
```mermaid
sequenceDiagram
  participant UI as client (picker / Configure Run / results page)
  participant API as server reviews module
  participant EX as run-executor (reuse)
  participant RC as reviewer-core (reuse)
  participant DB as Postgres
  UI->>API: estimates read
  API->>DB: mean duration/cost of done agent_runs
  UI->>API: POST /pulls/:id/review {agentIds}
  API->>DB: agent_runs (one batch_id) + multi_agent_runs (id = batch_id)
  API-->>UI: multi_agent_run_id + run ids
  API-)EX: executeRuns (background)
  EX->>EX: diff + intent once
  par each agent
    EX->>RC: reviewPullRequest
    RC-->>EX: grounded review, tokens, cost
    EX->>DB: review, findings, run status, run_traces
  end
  loop every 2 s while any agent is running
    UI->>API: results read by id
    API->>DB: runs + reviews + findings
    API-->>UI: runs, findings, groups (computed)
  end
  UI->>API: GET /runs/:id/trace and /runs/:id/events (drawer, reuse)
  UI->>API: POST /findings/:id/accept|dismiss · eval case (reuse)
```

| Producer → consumer | Channel | Sync / background | On failure |
|---|---|---|---|
| client → server | `POST /pulls/:id/review` with `agentIds`; `RunRequest` + response gain one field each, both `@devdigest/shared` copies **[reuse route]** | sync (ids), runs in background | 4xx envelope → error toast; nothing created (AC-14) |
| server → run-executor → reviewer-core | in-process, existing `ReviewRunDeps` ports **[reuse]** | background, concurrent | per-agent failure stored as `failed` + trace; others continue (AC-17) |
| server → client | results read by multi-agent run id; the existing `MultiAgentRun` contract reshaped to runs + findings + groups, both copies **[build]** | sync, polled while running | 404 → not-found state (AC-19); a failed refresh keeps the last data |
| server → client | estimates read **[build]** | sync | cards show "no estimate yet" |
| server → client | `GET /runs/:id/trace`, `GET /runs/:id/events` (SSE) → `RunTraceDrawer` **[reuse]** | sync / stream | the drawer's existing notes |
| client → server | finding action routes, eval-case routes (SPEC-03) **[reuse]** | sync | existing error toast |
| server → Export to CI (later) | persisted chain finding → review → `agent_runs.batch_id` = `multi_agent_runs.id` | — | — |

## Shared files (merge before Export to CI)
Navigation, touched by every M7/M8 screen — merge this feature first and keep these edits small:
- `client/src/vendor/ui/nav.ts` — a GLOBAL section with the Multi-Agent Review item (the
  `client/CLAUDE.md` exception to "do not touch `src/vendor/ui`").
- `client/messages/en/shell.json` — `nav.multi-agent` label (already present).
- `client/src/components/app-shell/helpers.ts` — `activeKeyFor` (already maps `/multi-agent`).

Shared with the PR page (S-7): `RunTraceDrawer`, `FindingCard` and `EvalCaseDialog` move out of
`client/src/app/repos/[repoId]/pulls/[number]/_components/` to a shared place, with the PR page's
imports updated and its tests unchanged.

Other shared files: both `@devdigest/shared` copies (`contracts/observability.ts`,
`contracts/platform.ts` `RunRequest`), `server/src/modules/reviews/run-executor.ts` (concurrency
only). No migration.

## Inputs (Provenance)
| Input | Source | Tag |
|---|---|---|
| Per-agent review, verdict, score, summary, findings | run-executor → reviewer-core, one review call per agent | `[reused: M2/M3 review flow]` |
| PR diff and PR intent (once per run) | `loadDiff`, IntentService | `[reused: M3-intent-layer]` |
| Run status, duration, tokens, cost, error | `agent_runs` | `[reused: M1-cost-badge]` |
| Parent run id | `agent_runs.batch_id` → `multi_agent_runs` | `[deterministic: DB]` |
| Time and cost estimates | mean over the agent's `done` runs with its current model | `[deterministic: DB]` |
| Finding groups and conflicts | grouping rule over stored findings | `[deterministic: grouping rule]` |
| Agents, descriptions, enabled flag | `agents` | `[deterministic: DB]` |
| Pull requests of the active repository | `pull_requests` | `[reused: starter PR import]` |
| Trace and live log | `run_traces`, `RunBus` SSE | `[reused: starter run flow]` |
| Finding actions, eval case | finding routes, SPEC-03 | `[reused: SPEC-03]` |

Pays for: 0 new LLM calls per run; the rest is reused or deterministic.

## Untrusted Inputs
| Source | Enters at | Mitigation |
|---|---|---|
| Model output: finding titles, rationale, fixes, summaries | columns, tabs, disagreement rows | already zod-parsed and grounded by reviewer-core; rendered as text or by the existing safe `Markdown` (`FindingCard`), never as raw HTML |
| PR title (GitHub) | Configure Run selector, results header | rendered as text |
| File paths in findings | `file:line` labels, grouping keys | rendered as text; compared as strings, never used as a path or URL |
| Live log lines (SSE) | `LiveLogStream` | existing text rendering |
| Agent ids in the request body | `POST /pulls/:id/review` | zod-validated array, each id looked up in the caller's workspace (AC-14) |
| Multi-agent run id in the URL | results read | parameterised lookup scoped to the workspace (AC-18) |

No new text reaches a prompt: the feature adds no prompt input.

## Design Gaps & UX Proposals
- G-1 The empty Configure Run design shows "Run multi-agent review (4)" enabled before a PR is
  picked — disabled until a PR and an agent are selected (AC-4). **[P]**
- G-2 The results header reads "fan-out via worktrees" — it says "parallel" (AC-21). **[P]**
- G-3 The Configure Run cards show a verdict-like sentence before anything ran — they show the
  agent's description (AC-5). **[P]**
- G-4 The design's disagreement rows include Architecture, which was not selected — takes only for
  agents in the run (AC-29). **[P]**
- G-5 "did not flag" notes have no producer — "did not flag" alone (AC-29). **[P]**
- G-6 "Reply to author" in the Tabs detail is left out (Non-goals). **[P]**
- G-7 The designs show "View trace" but not the drawer — it is the PR page's `RunTraceDrawer`,
  unchanged (AC-32). **[P]**
- G-8 The design's per-agent colours and icons have no data behind them — neutral columns, severity
  colours only (S-10). **[P]**
- G-9 The header's total time is the longest agent's duration (as in the design's "8.2s total"); the
  true wall time is measured for the benchmark (AC-21, AC-37). **[P]**
- G-10 The grounding gate's decisions are already persisted as trace log lines — R15 is met by
  reuse, no new trace field (AC-35). **[P]**
- G-11 "Relevant evals from L06" = the SPEC-03 eval runs of the benchmark's agents before and after
  the change (AC-39). **[P]**

## [NEEDS CLARIFICATION]
None open. Answered by the owner on 2026-12-15 (batch 1, all recommended answers):
- Q-1 Agents of one call run concurrently inside the existing `executeRuns` → R8, AC-16.
- Q-2 "Similar meaning" = same category or ≥ 50 % normalized title-word overlap → R4, AC-25.
- Q-3 The disagreement list (toggle off) is the grouped view, plus "+N agents" chips → R4, AC-28,
  AC-29.
- Q-4 Learn is shown disabled with "Available with Memory" → R7, AC-23.
