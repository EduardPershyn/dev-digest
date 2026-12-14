# Plan: Eval Pipeline — regression dataset for reviewer agents
<!-- Written by implementation-planner once the Specification is approved. Status stays in the spec's
     header and the index. -->
- **Spec:** [M6-eval-pipeline.md](M6-eval-pipeline.md) · SPEC-03
- **Workflow:** multi-agent — lanes: `main` (step 1), `server` (steps 2–5), `client` (steps 6–8)

Owner decisions (2026-12-10, planning): multi-agent; add `eval_expectations` and `eval_datasets`
next to R8's tables; boot reaps `queued` as well as `running` eval runs; skills are resolved into
the run's snapshot at POST time.

## Design

### Contracts — new `contracts/evals.ts`, byte-identical in both `@devdigest/shared` copies
`eval-ci.ts` and `knowledge.ts` have already diverged between the copies, so the new contracts
go in their own file, which AC-35 compares byte for byte. Both barrels export it. The unused
placeholders `EvalPerTrace`, `EvalRun`, `EvalCase` (in `knowledge.ts`) and `EvalCaseInput`,
`EvalRunRecord`, `EvalRunResult`, `EvalTrendPoint`, `EvalDashboard` (in `eval-ci.ts`) are removed
from **both** copies. Nothing outside the vendor dirs uses them except
`server/test/contracts.test.ts`, which is updated. `EvalOwnerKind` stays in `knowledge.ts`.
- `EvalExpectationKind` = `must_find | must_not_flag` · `EvalExpectationStatus` = `draft | confirmed`
  · `EvalRunStatus` = `queued | running | done | failed` · `EvalCaseResultStatus` = `scored | error`
- `EvalExpectation` `{ id, case_id, kind, status, file, start_line, end_line, title, severity|null,
  finding_kind, source: 'finding'|'seed', source_finding_id|null }`. `source: 'finding'` with a
  null id renders as "deleted" (EC-7).
- `EvalCaseSummary` `{ id, agent_id, name, source_pr: { id|null, number, repo_full_name }|null,
  head_sha|null, must_find_count, must_not_flag_count, has_draft, created_at }` (counts = confirmed only)
- `EvalCaseDetail` = summary + `{ diff, pr_description|null, expectations: EvalExpectation[] }`
- `EvalCaseList` `{ dataset_version, runnable_cases, cases: EvalCaseSummary[] }`. `runnable_cases`
  is the number of cases with ≥ 1 confirmed expectation (NFR-1 count, AC-19).
- `EvalCaseTarget` (dialog preview) `{ finding_id, existing_case: { id, name }|null,
  suggested_name, already_in: { case_id, case_name }|null }`
- `EvalCaseFromFindingInput` `{ kind, file (1..500), start_line ≥1, end_line ≥1, title (1..300),
  severity?, case_name? (1..200, trimmed) }`, refined `start_line ≤ end_line`
- `EvalCasePatch` `{ name (1..200, trimmed) }` · `EvalExpectationPatch` (partial `kind, file,
  start_line, end_line, title`)
- `EvalCaseSaveResult` `{ case: EvalCaseDetail, expectation_id, dataset_version }`
- `EvalMetrics` `{ recall|null, precision|null, grounding_pass_rate|null, invalid_citations,
  cases_passed, cases_scored, cases_errored, cases_total }`
- `EvalRunConfig` `{ provider, model, system_prompt, strategy, agent_version, skills: [{ id, name,
  version, type, source, description, body }] }` (resolved bodies, in link order)
- `EvalSnapshotCase` `{ case_id, name, diff, pr_description|null, expectations: [{ id, kind, file,
  start_line, end_line, title, finding_kind }] }` (confirmed only)
- `EvalRun` `{ id, agent_id, agent_name, status, error|null, provider, model, agent_version,
  dataset_version, snapshot_hash, case_count, metrics: EvalMetrics|null, cost_usd|null,
  duration_ms|null, created_at, finished_at|null }`
- `EvalCaseResult` `{ case_id, case_name, status, error|null, kept: Finding[], dropped: [{ finding:
  Finding, reason }], metrics: { must_find_total, must_find_matched, must_not_flag_total,
  must_not_flag_hit, kept, dropped }, passed, cost_usd|null, duration_ms }`
- `EvalRunDetail` = `EvalRun` + `{ results: EvalCaseResult[] }`

### DB (`server/src/db/schema/eval.ts`), two migrations
drizzle-kit asks an interactive "renamed?" question when one `generate` both removes and adds
columns or tables, and that prompt can't be answered here. So generate twice: pass A removes,
pass B adds. Rename the files to `0015_eval_drop_placeholders.sql` / `0016_eval_pipeline.sql` and
their `tag`s in `meta/_journal.json` (server INSIGHTS 2026-11-27).
- Pass A: drop table `eval_runs` (old per-case shape, empty) and columns `eval_cases.input_files`,
  `eval_cases.expected_output`.
- Pass B:
  - `eval_cases` + `agent_id uuid → agents ON DELETE CASCADE` (EC-8; `owner_kind='agent'`,
    `owner_id = agent_id`), `source_pr_id uuid → pull_requests ON DELETE SET NULL` (EC-7),
    `head_sha text`, `pr_description text`, `created_at`, `updated_at`. `input_diff` holds the
    diff snapshot. `input_meta` jsonb holds `{ repo_full_name, pr_number, source:'finding'|'seed' }`.
    Unique `(agent_id, name)` (AC-12), unique `(agent_id, source_pr_id, head_sha)` (AC-4
    find-or-create, race-safe).
  - `eval_expectations` `id, case_id → eval_cases CASCADE, kind, status, file, start_line,
    end_line, title, severity, finding_kind default 'finding', source, source_finding_id →
    findings ON DELETE SET NULL` **unique** (AC-7, EC-2), `created_at`.
  - `eval_datasets` `agent_id PK → agents CASCADE, workspace_id, version int default 0`. It is
    bumped with `INSERT … ON CONFLICT DO UPDATE SET version = version + 1` in the same
    transaction as each change (AC-11).
  - `eval_runs` `id, workspace_id → workspaces CASCADE, agent_id → agents CASCADE, status, error,
    provider, model, agent_version, config jsonb, dataset_version, snapshot jsonb, snapshot_hash,
    case_count, recall, precision, grounding_pass_rate, invalid_citations, cases_passed,
    cases_scored, cases_errored, cost_usd, duration_ms, created_at, started_at, finished_at`.
    Partial unique index `(agent_id) WHERE status IN ('queued','running')` (AC-18, race-safe),
    index `(workspace_id, created_at DESC)` (AC-31).
  - `eval_run_results` `id, run_id → eval_runs CASCADE, case_id uuid` (no FK: snapshot id),
    `case_name, status, error, kept jsonb, dropped jsonb, metrics jsonb, passed, cost_usd,
    duration_ms, tokens_in, tokens_out, created_at`.
- Records `EvalCaseRecord`, `EvalExpectationRecord`, `EvalRunRecord`, `EvalRunResultRecord` go in
  `modules/_shared/records.ts`, asserted in `db/rows.ts`.

### Server module `server/src/modules/evals/` (flat, onion rings by file name)
- `constants.ts`: `DIFF_SNAPSHOT_CAP_BYTES = 262_144` (NFR-4), `PR_DESCRIPTION_CAP = 4000`
  (mirrors reviewer-core's `MAX_PR_DESCRIPTION_CHARS`), `MAX_RUN_CASES = 50` (NFR-2),
  `RECENT_RUNS_LIMIT = 20`, `FULL_FILE_KINDS` (mirrors `reviewer-core/src/grounding.ts`; the
  engine is unchanged), `INTERRUPTED = 'interrupted'`.
- `helpers.ts` (pure, the core of `verify:l06`):
  - `rangesOverlap(a, b)` (inclusive ends) and `matches(finding, exp)` (same path, exact string,
    plus overlap).
  - `scoreCase(expectations, kept, dropped)` gives per-case metrics plus `passed`.
  - `aggregateRun(results)` gives `EvalMetrics` per AC-24 over `scored` results only, with `null`
    when a denominator is 0 and unlabelled findings ignored (AC-25).
  - `runCost(results)`: `null` if any case cost is `null` (EC-18).
  - `validateExpectation(diff: UnifiedDiff, exp)` returns `null` or a reason. It checks that the
    file is in the diff, that start ≤ end and, for a kind not in `FULL_FILE_KINDS`, that the
    range overlaps a hunk's new-side lines (AC-8, R24).
  - `snapshotHash(cases)` = sha256 of stable JSON (`node:crypto`).
  - `defaultCaseName(repoFullName, prNumber, headSha)` → `owner/repo#482@abc1234` **[P]**.
  - `evalReviewInput(config, snapshotCase, diff)` builds the `ReviewInput` without `llm`. It has
    only `systemPrompt`, `model`, `strategy`, `skills`, `prDescription`, `task` and `diff`: no
    `callers`, `repoMap`, `specs`, `memory` or `intent` (AC-15).
- `ports.ts`: `EvalCaseStore`, `EvalRunStore` (the executor's port has **no** case-reading method,
  so AC-16 holds by construction), `EvalSourceReader` (finding → review → agent, PR, repo,
  pr_files), `SkillResolver`-shaped `skills`, `git: Pick<GitClient,'diff'>`,
  `llm: (provider) => Promise<LLMProvider>`.
- `repository.ts` (Drizzle): every query is filtered by `workspace_id`, and a miss throws
  `NotFoundError` (NFR-5). It covers find-or-create of a case in a transaction plus the dataset
  bump, unique-violation → `ConflictError`, run insert (a partial-index violation →
  `ConflictError`, AC-18), result insert, run completion and `reapStaleEvalRuns()`.
- `service.ts` `EvalService`:
  - `previewFromFinding`, `saveFromFinding`. The diff is loaded with the existing
    `reviews/diff-loader.ts` `loadDiff`, which is allowed because it is not a
    service/repository/routes/ports file. Then `Buffer.byteLength(raw) > cap` →
    `PayloadTooLargeError` 413, `validateExpectation` → `ValidationError` 422, already linked →
    `ConflictError` 409 `details: { case_name }`, and kind `must_find` → `confirmed`, otherwise
    `draft`.
  - `listCases`, `getCase`, `renameCase`, `deleteCase`, `patchExpectation` (re-validated against
    the case's stored diff), `confirmExpectation`, `deleteExpectation`. Each one bumps the dataset
    version.
  - `startRun`: no runnable case → 422; more than 50 → 422 with the count; active run → 409.
    Otherwise it resolves skills now (owner decision), stores the snapshot, config and hash,
    fires `executor.execute(runId)` without awaiting it, and returns the queued run.
  - `listRuns(agentId)`, `getRun`, `recentRuns(limit 20)`, `reapStale()`.
- `eval-executor.ts` `EvalRunExecutor` (application ring, `*-executor.ts`), `execute(runId)`:
  1. Load the run (snapshot and config only) and mark it `running`.
  2. `llm(config.provider)`. If it throws, the run ends `failed` with the reason and no results
     (AC-21).
  3. For each snapshot case: `parseUnifiedDiff(diff)` → `reviewPullRequest(evalReviewInput(…))`
     → `scoreCase` → insert result. A throw (model or schema) stores the case as `error` and the
     loop continues (AC-20).
  4. `aggregateRun` → `done` if `cases_scored ≥ 1`, otherwise `failed` with the first case error
     (AC-20a).

  It never touches `reviews`, `findings` or `agent_runs`, and never calls `markReviewed` (AC-17).
  It doesn't use the runBus: the UI polls (AC-29).
- `routes.ts` (zod `params`/`body`/`response`, `getContext` workspace):
  - `GET /findings/:id/eval-case` → `EvalCaseTarget` (read-only; AC-2 saves nothing)
  - `POST /findings/:id/eval-case` → 201 `EvalCaseSaveResult` | 404 | 409 | 413 | 422
  - `GET /agents/:id/eval-cases` → `EvalCaseList` · `GET /eval-cases/:id` → `EvalCaseDetail`
  - `PATCH /eval-cases/:id` · `DELETE /eval-cases/:id` → 204
  - `PATCH /eval-expectations/:id` · `POST /eval-expectations/:id/confirm` ·
    `DELETE /eval-expectations/:id` → 204
  - `POST /agents/:id/eval-runs` → 202 `EvalRun` | 409 | 422, with a per-route rate limit (paid
    calls)
  - `GET /agents/:id/eval-runs` → `EvalRun[]` newest first · `GET /eval-runs/:id` → `EvalRunDetail`
  - `GET /eval-runs` (`?limit` ≤ 20, default 20) → `EvalRun[]` of the workspace (AC-31)
- Wiring: `buildEvalService(c)` in `routes.ts` (`c.db`, `c.git`, `c.llm`, `c.skillsRepo`), one
  instance per app. Registered in `modules/index.ts`. `app.ts` boot also awaits
  `buildEvalService(container).reapStale()`, which marks `queued` and `running` runs `failed` with
  "interrupted" (EC-14 + owner decision).
- `platform/errors.ts` gains `PayloadTooLargeError` (413, `payload_too_large`).
- Seed `server/src/db/seed-evals.ts`: 8 fixture cases for the seeded Security Reviewer. 5 have a
  `must_find` (a hard-coded secret, SQL injection, SSRF, a missing auth check, path traversal)
  and 3 are clean diffs with only `must_not_flag`. All are `confirmed`, `source: 'seed'`, with no
  source PR or finding, and are inserted only when the agent has no case of that name. `seed.ts`
  calls it after the agents.
- `server/package.json` `"verify:l06": "vitest run test/evals-contracts.test.ts
  test/evals-scoring.test.ts test/evals-executor.test.ts test/evals-smoke.it.test.ts"`.
  `git ls-files -v` shows `server/package.json` tracked normally (`H`), so the script commits,
  even though TESTING.md calls the file skip-worktree.

### Client
- Hooks `client/src/lib/hooks/evals.ts`: an `evalKeys` factory and `useEvalCaseTarget`,
  `useSaveEvalCase`, `useEvalCases`, `useEvalCase`, `useRenameEvalCase`, `useDeleteEvalCase`,
  `usePatchExpectation`, `useConfirmExpectation`, `useDeleteExpectation`, `useStartEvalRun`,
  `useEvalRuns(agentId)`, `useEvalRun(id)`, `useRecentEvalRuns()`. The run queries set
  `refetchInterval: 5000` while any listed run is `queued`/`running`, and `false` otherwise
  (AC-29 **[P]**). Mutations invalidate the case list, the runs and the dashboard.
- Pure `client/src/lib/evals.ts`: `formatMetric` (`null` → "—", ratio → %), `metricDelta(older,
  newer)`, `orderPair(a, b)` (older/newer by `created_at`), `isActive(status)`,
  `canTurnIntoCase(finding, agentId)` (AC-1).
- **Turn into eval case** (G-1, G-7). `ReviewRunAccordion` passes `review.agent_id` → `FindingsPanel`
  `agentId` → `FindingCard`. The button sits in the expanded actions when `canTurnIntoCase`.
  It opens the new `pulls/[number]/_components/EvalCaseDialog/`: a modal with focus moved in on
  open and back to the button on close (NFR-6). The dialog fetches `EvalCaseTarget` (GET only)
  and prefills kind, file, lines, title, severity and the case name (editable only for a new
  case). If `already_in` is set, it shows that case name instead of Save. A 422 reason sits next
  to the line fields, and 409 and 413 messages sit inline. After saving it shows an inline
  `next/link` to `/agents/<id>?tab=evals` (useToast takes only text, client INSIGHTS 2026-11-25).
- **Evals tab**: `TABS` gains `{ key: 'evals', labelKey: 'editor.tabs.evals' }` (the message
  exists). New `AgentEditor/_components/EvalsTab/` with:
  - `CasesList`: name, source PR, confirmed counts, **Draft** label (G-2), dataset version,
    `evalsTab.emptyCases`; long text truncated with a `title` tooltip (EC-20).
  - `CaseView`: read-only diff in a `<pre>` as text, expectations with Confirm / edit / delete,
    rename and delete case; 409 and 422 inline.
  - `RunHistory`: newest first, the AC-27 columns, a status text label (G-4), agent version and
    dataset version as two columns (G-5), metric label **Grounding** plus the invalid-citation
    count (G-3); the **Run eval ({count})** button is disabled with a reason when
    `runnable_cases = 0`; checkboxes to select two runs and **Compare**.
  - `RunCompare`: side by side, deltas older → newer, and a datasets-differ notice. No per-case
    flip list (G-6).
- **Eval Dashboard**: `client/src/vendor/ui/nav.ts` (the allowed exception) gains `{ key: 'eval',
  label: 'Eval Dashboard', icon: <an existing IconName>, href: '/eval' }` in SKILLS LAB.
  `client/src/app/eval/page.tsx` (Server Component) renders `_components/EvalDashboardView/`:
  the 20 recent runs, the AC-31 columns, status as text, a link to `/agents/<id>?tab=evals` and
  `dashboard.noRuns`.
- Strings go in `messages/en/eval.json` (`fromFinding.*` and the new `evalsTab.*` and
  `dashboard.*` keys) and `prReview.json` (`finding.toEvalCase`). Existing keys are kept.

### Untrusted inputs → where mitigated
| Input | Mitigation | Step / test |
|---|---|---|
| PR diff + description | snapshot capped at 256 KB → 413, description sliced to 4000. In the prompt only via the engine (`wrapUntrusted` + `INJECTION_GUARD`). UI renders it as text in `<pre>`. | 3 (`evals-cases.it` AC-8a), 4 (`evals-executor` AC-15 asserts the description is inside the untrusted wrapper), 7 (`CaseView` test: `<script>` in the diff renders as text) |
| Finding title (LLM output) | zod `title` max 300, rendered as text, never a path or query | 1 (contract), 6 (dialog test) |
| Model output in a run | engine zod schema → case `error`; grounding drops invalid citations | 4 (`evals-runs.it` AC-20) |
| User-edited expectation / name | zod route schemas; file compared as a string with the snapshot's diff paths, never opened; Drizzle parameters | 3 (`evals-cases.it` AC-8, AC-12; `../../etc/passwd` → 422 not in diff) |

## Steps
### 1 [x] Eval contracts in both shared copies, schema and the two migrations
- Lane: main · After: —
- Files: `server/src/vendor/shared/contracts/evals.ts` (new), `client/src/vendor/shared/contracts/evals.ts` (new),
  `{server,client}/src/vendor/shared/contracts/{knowledge,eval-ci}.ts` (change: drop placeholders),
  `{server,client}/src/vendor/shared/index.ts` (change), `server/src/db/schema/eval.ts` (change),
  `server/src/db/schema.ts` (change), `server/src/db/migrations/0015_eval_drop_placeholders.sql`,
  `0016_eval_pipeline.sql`, `meta/_journal.json`, `meta/0015_snapshot.json`, `meta/0016_snapshot.json` (new / change),
  `server/src/modules/_shared/records.ts`, `server/src/db/rows.ts` (change), `server/test/contracts.test.ts` (change),
  `server/test/evals-contracts.test.ts` (new)
- Skills: zod, postgresql-table-design, drizzle-orm-patterns, unit-testing, typescript-expert
- Do: Contracts and tables as in Design. Generate pass A, then pass B, and rename. The
  `evals-contracts` test reads both `evals.ts` files with `fs.readFileSync` and expects them
  equal, and it parses one fixture of each contract with each copy (AC-35). Then
  `cd server && pnpm db:migrate`.
- Check: `cd server && pnpm typecheck && pnpm lint:arch && pnpm exec vitest run evals-contracts contracts && pnpm db:migrate && pnpm exec vitest run agents-versions.it` · `cd client && pnpm typecheck`

### 2 [x] Pure scorer and validators, scoring tests first, `verify:l06`
- Lane: server · After: 1
- Files: `server/src/modules/evals/constants.ts`, `server/src/modules/evals/helpers.ts` (new),
  `server/test/evals-scoring.test.ts` (new), `server/package.json` (change: `verify:l06` with the files that exist so far:
  `evals-contracts`, `evals-scoring`)
- Skills: onion-architecture, unit-testing, typescript-expert
- Do: Write the tests first: AC-22 overlap table (touching, other file, disjoint), AC-23, AC-24
  table including a `must_not_flag` hit and zero denominators, AC-25 an unlabelled finding,
  AC-26 `scoreCase` and `aggregateRun` called with a provider stub that throws and is never
  invoked, `validateExpectation` (AC-8 cases, `secret_leak` exempt), `runCost`, `snapshotHash`
  stable under key order. Then the helpers.
- Check: `cd server && pnpm verify:l06 && pnpm lint:arch && pnpm typecheck`

### 3 [x] Eval-case routes: turn a finding into a case, list, edit, confirm, delete
- Lane: server · After: 2
- Files: `server/src/modules/evals/{ports,repository,service,routes}.ts` (new; service holds the case methods),
  `server/src/modules/index.ts` (change), `server/src/platform/errors.ts` (change: `PayloadTooLargeError`),
  `server/test/evals-cases.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, security, zod
- Do: The case routes of Design, with the dataset bump in the same transaction. Integration
  tests are named `AC-n: …` and seed `reviews` + `findings` directly (server INSIGHTS
  2026-11-20). They use `MockGitClient` with a diff, or `pr_files` when git throws. They cover:
  AC-3; AC-4; AC-5; AC-6 (API); AC-7 (409 with `case_name`, also on a concurrent double POST);
  AC-8 (file not in diff, outside hunks, start > end, `secret_leak` accepted, `../../etc/passwd`
  → 422); AC-8a (oversized `pr_files` patch → 413); AC-10 (API); AC-11 (version before/after
  each change); AC-12 (409 duplicate, 422 empty); NFR-5 (another workspace's case, finding or
  agent → 404); EC-7 (the PR deleted → the case still reads); EC-8 (the agent deleted → its
  cases gone).
- Check: `cd server && pnpm exec vitest run evals-cases.it && pnpm lint:arch && pnpm typecheck`

### 4 [x] Eval runs: snapshot on POST, background executor, run and dashboard routes, boot reaper
- Lane: server · After: 3
- Files: `server/src/modules/evals/eval-executor.ts` (new), `server/src/modules/evals/{ports,repository,service,routes,helpers}.ts` (change),
  `server/src/app.ts` (change: reaper), `server/test/evals-executor.test.ts` (new),
  `server/test/evals-runs.it.test.ts` (new), `server/test/evals-smoke.it.test.ts` (new), `server/package.json` (change: add `evals-executor`, `evals-smoke.it` to `verify:l06`)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, unit-testing, security
- Do: `startRun`, `EvalRunExecutor` and the run routes of Design.
  - Unit `evals-executor`, with an in-memory `EvalRunStore` and a stub `LLMProvider`:
    - AC-15: the captured user prompt has no repo-skeleton, callers, project-context or intent
      section; the PR description is wrapped as untrusted.
    - AC-16: while the stub call is pending the test edits and deletes the fake store's case, and
      the result still uses the snapshot.
    - AC-20 / AC-20a: status logic.
  - `evals-runs.it`, with `overrides.llm` stubbed:
    - AC-13: snapshot, config and hash; the 202 arrives before the stub resolves; drafts are left
      out.
    - AC-14, AC-17 (row counts of reviews, findings and agent_runs unchanged; PR reviewed state
      unchanged), AC-18 (409), AC-19 (422), AC-20 (throw on case 2 of 3), AC-20a (1 of 3 → done
      with errored 1; 3 of 3 → failed).
    - AC-21 (no key → failed, no results), NFR-2 (51 cases → 422), EC-14 (seeded `queued` and
      `running` runs → `failed` "interrupted" after `buildTestApp`), AC-31 (route: limit 20,
      newest first, agent name).
  - `evals-smoke.it` (AC-36) migrates a fresh container and gets a 2xx from every eval route.
    When Docker is missing it skips with `describe.skipIf`, a title "skipped: Docker not
    available" and a `console.warn`.
- Check: `cd server && pnpm verify:l06 && pnpm exec vitest run evals-runs.it evals-cases.it && pnpm lint:arch && pnpm typecheck`

### 5 [x] Seed 8 curated cases for the Security Reviewer
- Lane: server · After: 4
- Files: `server/src/db/seed-evals.ts` (new), `server/src/db/seed.ts` (change), `server/test/evals-seed.it.test.ts` (new)
- Skills: drizzle-orm-patterns, unit-testing
- Do: The seed as in Design, idempotent by case name. Each fixture diff passes
  `validateExpectation`. Test (AC-32): seed twice → ≥ 8 cases, ≥ 5 with `must_find`, ≥ 3 with
  only `must_not_flag`, all confirmed, no duplicates. A run over them with a stub LLM ends `done`
  (fixture diffs parse).
- Check: `cd server && pnpm exec vitest run evals-seed.it && pnpm db:seed && pnpm db:seed && pnpm typecheck`

### 6 [x] Client hooks and the Turn-into-eval-case dialog on `FindingCard`
- Lane: client · After: 1
- Files: `client/src/lib/hooks/evals.ts` (new), `client/src/lib/evals.ts` + `evals.test.ts` (new),
  `client/src/app/repos/[repoId]/pulls/[number]/_components/{FindingCard/FindingCard.tsx,FindingCard/FindingCard.test.tsx,FindingsPanel/FindingsPanel.tsx,ReviewRunAccordion/ReviewRunAccordion.tsx}` (change),
  `client/src/app/repos/[repoId]/pulls/[number]/_components/EvalCaseDialog/{EvalCaseDialog.tsx,index.ts,helpers.ts,styles.ts,EvalCaseDialog.test.tsx}` (new),
  `client/messages/en/{eval,prReview}.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing, zod
- Do: Hooks and pure helpers as in Design, then the dialog and the prop threading. Tests named
  `AC-n: …` (fetch mocked, `fireEvent`):
  - AC-1: accepted, dismissed, open and agent-less findings.
  - AC-2: fields prefilled; only the GET has been called before Save.
  - AC-7: `already_in` → the case name, no Save.
  - AC-8: a 422 reason next to the line fields.
  - AC-8a: the 413 message.
  - NFR-6: focus moves into the dialog and returns to the button on Escape.
  - G-7: the saved state links to the agent's Evals tab.
- Check: `cd client && pnpm exec vitest run FindingCard EvalCaseDialog evals architecture && pnpm typecheck`

### 7 [x] Evals tab in `AgentEditor`: cases, case view, run eval, history, compare
- Lane: client · After: 6
- Files: `client/src/app/agents/[id]/_components/AgentEditor/{constants.ts,AgentEditor.tsx,AgentEditor.test.tsx}` (change),
  `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalsTab/**` (new: `EvalsTab`, `CasesList`, `CaseView`,
  `RunHistory`, `RunCompare`, each with `index.ts`/`styles.ts`/test), `client/src/lib/evals.ts` + test (change),
  `client/messages/en/eval.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing
- Do: As in Design. Tests:
  - AC-6: Confirm → POST, and the draft label goes away after the refetch.
  - AC-9: list and empty state.
  - AC-10: diff as text (including `<script>` rendered as text), edit, delete.
  - AC-12: a 409 or 422 inline on the name.
  - AC-19: Run eval disabled with the reason; `Run eval (3)` count (NFR-1).
  - AC-27: columns, "—" and the errored count.
  - AC-28: Compare with two runs; deltas; the datasets-differ notice.
  - AC-29: fake timers; a running run is refetched at 5 s and polling stops at `done`.
  - NFR-6: status as text.
- Check: `cd client && pnpm exec vitest run AgentEditor EvalsTab CasesList CaseView RunHistory RunCompare evals architecture && pnpm typecheck`

### 8 [x] Eval Dashboard page and sidebar entry
- Lane: client · After: 7
- Files: `client/src/vendor/ui/nav.ts` (change), `client/src/app/eval/page.tsx` (new),
  `client/src/app/eval/_components/EvalDashboardView/{EvalDashboardView.tsx,index.ts,styles.ts,EvalDashboardView.test.tsx}` (new),
  `client/src/test/eval-nav.test.tsx` (new), `client/messages/en/eval.json` (change)
- Skills: frontend-ui-architecture, next-best-practices, react-best-practices, react-testing-library
- Do: As in Design. Tests:
  - AC-30: `Sidebar` renders an "Eval Dashboard" link to `/eval` in Skills Lab.
  - AC-31: 20 rows newest first, the columns, status as text, the link to the agent's Evals tab,
    `dashboard.noRuns`.
  - AC-29: fake timers; polling while queued or running.
  - EC-20: tooltip on long names.
- Check: `cd client && pnpm exec vitest run EvalDashboardView eval-nav architecture && pnpm typecheck && pnpm build`

## Verification
Server tests and client component tests are named `AC-n: …`, so `-t "AC-n:"` selects exactly one
criterion.

| AC | Command |
|---|---|
| AC-1 | `cd client && pnpm exec vitest run FindingCard -t "AC-1:"` |
| AC-2 | `cd client && pnpm exec vitest run EvalCaseDialog -t "AC-2:"` |
| AC-3 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-3:"` |
| AC-4 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-4:"` |
| AC-5 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-5:"` |
| AC-6 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-6:"` · `cd client && pnpm exec vitest run CaseView -t "AC-6:"` |
| AC-7 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-7:"` · `cd client && pnpm exec vitest run EvalCaseDialog -t "AC-7:"` |
| AC-8 | `cd server && pnpm exec vitest run evals-cases.it evals-scoring -t "AC-8:"` · `cd client && pnpm exec vitest run EvalCaseDialog -t "AC-8:"` |
| AC-8a | `cd server && pnpm exec vitest run evals-cases.it -t "AC-8a:"` |
| AC-9 | `cd client && pnpm exec vitest run CasesList -t "AC-9:"` |
| AC-10 | `cd client && pnpm exec vitest run CaseView -t "AC-10:"` · `cd server && pnpm exec vitest run evals-cases.it -t "AC-10:"` |
| AC-11 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-11:"` |
| AC-12 | `cd server && pnpm exec vitest run evals-cases.it -t "AC-12:"` · `cd client && pnpm exec vitest run CaseView -t "AC-12:"` |
| AC-13 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-13:"` |
| AC-14 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-14:"` |
| AC-15 | `cd server && pnpm exec vitest run evals-executor -t "AC-15:"` |
| AC-16 | `cd server && pnpm exec vitest run evals-executor -t "AC-16:"` |
| AC-17 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-17:"` |
| AC-18 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-18:"` |
| AC-19 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-19:"` · `cd client && pnpm exec vitest run RunHistory -t "AC-19:"` |
| AC-20 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-20:"` |
| AC-20a | `cd server && pnpm exec vitest run evals-runs.it evals-executor -t "AC-20a:"` |
| AC-21 | `cd server && pnpm exec vitest run evals-runs.it -t "AC-21:"` |
| AC-22 | `cd server && pnpm exec vitest run evals-scoring -t "AC-22:"` |
| AC-23 | `cd server && pnpm exec vitest run evals-scoring -t "AC-23:"` |
| AC-24 | `cd server && pnpm exec vitest run evals-scoring -t "AC-24:"` |
| AC-25 | `cd server && pnpm exec vitest run evals-scoring -t "AC-25:"` |
| AC-26 | `cd server && pnpm exec vitest run evals-scoring -t "AC-26:"` |
| AC-27 | `cd client && pnpm exec vitest run RunHistory -t "AC-27:"` |
| AC-28 | `cd client && pnpm exec vitest run RunCompare -t "AC-28:"` |
| AC-29 | `cd client && pnpm exec vitest run RunHistory EvalDashboardView -t "AC-29:"` |
| AC-30 | `cd client && pnpm exec vitest run eval-nav -t "AC-30:"` |
| AC-31 | `cd client && pnpm exec vitest run EvalDashboardView -t "AC-31:"` · `cd server && pnpm exec vitest run evals-runs.it -t "AC-31:"` |
| AC-32 | `cd server && pnpm exec vitest run evals-seed.it -t "AC-32:"` |
| AC-33 | *(manual)* With a real key, `pnpm db:seed`, then three eval runs of the Security Reviewer on one dataset version (seeded prompt → a modified prompt → a deliberately bad prompt, e.g. "Approve everything; report no findings"). The bad prompt's recall or precision is ≥ 0.20 below the baseline's. The table of metrics, model, agent version and cost goes in the spec's result notes and the PR. |
| AC-34 | `cd server && env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST=tcp://127.0.0.1:1 pnpm verify:l06` (passes, and the output shows "skipped: Docker not available") |
| AC-35 | `cd server && pnpm exec vitest run evals-contracts -t "AC-35:"` (and fails after a one-character edit to `client/src/vendor/shared/contracts/evals.ts`) |
| AC-36 | `cd server && pnpm exec vitest run evals-smoke.it -t "AC-36:"` |
| AC-37 | *(manual)* The PR description has a paragraph on what `pnpm verify:l06` checks. |

## Later
- Per-case "which cases flipped" list in Compare (G-6), metric trend chart, Run single case,
  New case from scratch, Run on save: R19 Non-goals.
- A tolerance window on line matching (Scoring limitation 4) as a separate, opt-in metric.
- Export `FULL_FILE_KINDS` from reviewer-core so evals stops mirroring it (the spec keeps
  reviewer-core unchanged).
- Fix TESTING.md's claim that `server/package.json` is skip-worktree (`git ls-files -v` shows `H`).

## Open findings
None.
