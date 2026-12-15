# Insights — server

Findings specific to `server/`, including `src/modules/repo-intel/`.
Cross-module lessons go in `../INSIGHTS.md`.

Written by the `engineering-insights` skill (`../.claude/skills/engineering-insights/`).
Entries are at most 5 lines; edit or delete them when they go stale, and prune per the
skill's `PRUNE.md`. No session notes. Entry format:

```
- **YYYY-MM-DD** — <specific fact and what to do>. Why: <cause>. Ref: `path:line`
```

## What Works

- **2026-11-25** — Integration tests that need a stubbed repo-intel answer can pass
  `overrides.repoIntel: { getConventionSamples: async () => [...] } as unknown as RepoIntel`
  together with a temp-dir clone (`repos.clone_path`), because the conventions routes call
  only that method. A review run on the same DB needs a **second** `buildApp` without the
  stub, since the executor calls other `RepoIntel` methods. Ref: `server/test/conventions.it.test.ts`
- **2026-11-27** — To queue an exact N-agent batch in an integration test, disable every agent
  in the workspace, create the N agents via `POST /agents`, then `POST /pulls/:id/review
  { all: true }`. Why: `all` also runs the seeded agents (extra runs and mock calls), and
  `agentId` queues one agent per batch. Ref: `server/test/reviews-intent.it.test.ts` (`setupTwoAgents`)
- **2026-11-20** — For findings/reviews tests, seed `reviews` and `findings` rows directly with
  explicit `createdAt` instead of running agents: faster, with deterministic ordering.
  `reviews.agent_id` has no FK, so random UUIDs work. Ref: `server/test/reviews.it.test.ts`,
  `server/src/db/schema/reviews.ts:18`
- **2026-12-15** — `MockGitHubClient` answers every repository with the same workflow runs and
  artifacts, so a multi-repo CI ingest test needs a per-repo subclass (`PerRepoGitHub`). A
  workspace-wide `GET /ci/runs` test also needs its own workspace (an `AuthProvider` override),
  or installations left by other tests in the file are ingested too. Ref: `server/test/ci-runs.it.test.ts`

## What Doesn't Work

- **2026-12-15** — Don't assert wall time from `POST /pulls/:id/review` to the last run's end in an
  `.it.test`: it failed once under the full parallel `.it.test` run (the shared diff/intent
  pre-work slows under DB load). Time the model calls in a `MockLLMProvider` subclass (first
  start → last end) and prove concurrency with an in-flight gate (`maxInFlight`).
  Ref: `server/test/multi-agent-run.it.test.ts` (AC-16)

## Codebase Patterns

- **2026-11-19** — A review batch (one `POST /pulls/:id/review`) is identifiable only via
  `agent_runs.batch_id`; `ran_at` differs per row (each insert gets its own `defaultNow()`), and
  rows before migration `0010` have `batch_id = null`. Group by `batch_id`, never by timestamp.
  Ref: `server/src/modules/reviews/service.ts` (`runReview`)
- **2026-11-20** — The PR list uses three different selection rules on purpose: `findings` =
  latest review per agent, `score` = latest review of any agent, `cost_usd` = all runs. Don't
  "unify" them without a spec change. Ref: `server/src/modules/pulls/findings-summary.ts`,
  `server/README.md` (PR-list findings)
- **2026-11-24** — `runOneAgent` calls `completeAgentRun(status: 'done')` BEFORE `saveRunTrace`,
  so a test that waits for the run and then reads `run_traces` can find no row yet; poll for the
  trace row. Likely why `reviews.it.test.ts:203` (`trace.config.model` undefined) failed in 2 of
  4 full `.it.test` runs (1 of 3 on 2026-12-04) but passes alone. Ref: `server/src/modules/reviews/run-executor.ts`
- **2026-11-27** — `Container.intentService` is ONE cached instance on purpose: intent routes and
  the reviews pre-work share its per-PR in-flight promise map, so never build a second
  `IntentService` in a `routes.ts`. The container has no logger; pass the per-call `log`.
  Ref: `server/src/platform/container.ts` (`intentService`)
- **2026-11-27** — `pr_files` has no order column and `getPrFiles` has no `ORDER BY`, so
  "GitHub order" is only Postgres physical order: an `UPDATE` of one row (seen: setting
  `patch` on `src/config.ts` of seeded PR #482) moves it to the end of the list returned by
  `GET /pulls/:id/smart-diff` and the PR detail. Don't rely on file order after rewriting
  rows. Ref: `server/src/modules/reviews/repository/pull.repo.ts` (`getPrFiles`)
- **2026-12-01** — In `PullsRepository.saveDetail` the `pull_requests` UPDATE must stay the first
  statement, and every caller must go through `PullsStore.atomically`. Why: `pr_files` and
  `pr_commits` have no unique key, so under READ COMMITTED a transaction alone still lets two
  refreshes duplicate rows; the PR row lock serialises them. Ref: `server/src/modules/pulls/repository.ts`
- **2026-12-01** — A cancelled run can turn into `done`: a single-pass review checks cancellation
  only before its one model call, and `completeAgentRun` updates without a status guard (seen: cancelled
  15:33, `done` with a review 15:37). Don't treat `cancelled` as final while the call is in flight.
  Ref: `server/src/modules/reviews/repository/run.repo.ts`, `reviewer-core/src/review/run.ts:177`
- **2026-11-25** — `pnpm db:seed` links skills only to agents that have no links yet, so an
  existing DB keeps its old skill links after the seeded skills change; relink by hand in the
  agent's Skills tab. Ref: `server/src/db/seed.ts:304`
- **2026-12-01** — Index status `full` (so `getBlastRadius` `degraded: false`) does not mean every
  file was indexed: `clean` ignores files cut at `MAX_INDEXED_FILES` (`stats.bounded`) and files over
  `MAX_FILE_SIZE` (`stats.skippedTooLarge`), and nothing writes `repo_too_large`.
  Ref: `server/src/modules/repo-intel/pipeline/full.ts:250`, `walk.ts:66`
- **2026-12-15** — The agent update route is `PUT /agents/:id` with a partial body; there is no
  `PATCH /agents/:id`, though SPEC-04 (AC-24) says "agent PATCH". Save single agent fields
  (`ci_fail_on`, …) with `PUT` / `useUpdateAgent`. Ref: `server/src/modules/agents/routes.ts`

## Tool & Library Notes

- **2026-11-23** — dependency-cruiser: `node_modules` in `options.exclude` drops those edges, so
  `forbidden` rules with `to: node_modules/<sdk>/` silently never fire. Keep it only in
  `options.doNotFollow`, and prove a new rule fires with a throwaway violating file.
  Ref: `server/.dependency-cruiser.cjs`
- **2026-11-24** — A `*.it.test.ts` "skipped: Docker not available" means `dockerAvailable()`
  failed, not that Docker is down. In Claude Code's sandbox `docker info` hangs (socket blocked):
  run with the sandbox disabled. Under a full parallel run its 5 s timeout may also fire: run
  the file alone (`pnpm exec vitest run skills.it`). Ref: `server/test/helpers/pg.ts`
- **2026-11-23** — `pnpm typecheck` covers only `src/**` (`tsconfig.json` `include`) and vitest
  doesn't type-check, so type errors in `server/test/` go unnoticed by both.
  Ref: `server/tsconfig.json:28`
- **2026-11-27** — `pnpm db:generate` gives a migration a random name. Rename the `.sql` file to
  `00NN_<slug>.sql` and change its `tag` in `meta/_journal.json` to match, in the same change.
  Ref: `server/src/db/migrations/0013_intent_layer.sql`, `meta/_journal.json`
- **2026-12-05** — A per-route `config: { rateLimit: … }` does nothing in tests: `buildApp` registers
  `@fastify/rate-limit` only when `nodeEnv !== 'test'`. A 429 test must build its app with
  `nodeEnv: 'production'`. Pino is also silent in tests, so to assert a log line call
  `build<Feature>Service(app.container)` directly with a capture logger.
  Ref: `server/src/app.ts:109`, `server/test/brief.it.test.ts` (NFR-5, AC-22)

## Recurring Errors & Fixes

_None yet._

## Open Questions

- **2026-11-19** — In `test/reviews.it.test.ts` "run all enabled agents…", calling
  `waitForPrRuns(db, prId)` (no `expected`) runs until its 10s timeout: the seeded agents
  runs never all reach a terminal status under the mocks. Cause not investigated; that test
  deliberately does not wait. Ref: `server/test/helpers/runs.ts`
- **2026-11-27** — Tests are hermetic via `buildTestApp` (`TESTING.md`), but nothing stops
  `loadConfig` / the container from using real provider keys from `server/.env` when
  `NODE_ENV=test`. Decide whether it should refuse them. Ref: `server/src/platform/config.ts:1`
