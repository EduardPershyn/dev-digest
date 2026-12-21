# Testing & CI strategy

DevDigest is five independent packages (no workspace), so testing is organised
as **one suite per package**, each with its own CI workflow, runner, and path
filter. A package's suite runs only when that package (or a package it depends
on at type-check time) changes.

## Philosophy — typological, not exhaustive

We do **not** chase line coverage. Each suite covers the *kinds* of things that
can break in that layer — one happy path plus the edge that actually matters per
workflow — and deliberately skips the rest. Concretely:

- **Test behaviour at the seams**, not implementation details. Routes, adapters,
  contracts, the review pipeline, the rendered component.
- **Mock the outside world.** LLMs, GitHub, and git are stubbed via
  `server/src/adapters/mocks.ts` so unit tests are hermetic and key-free.
- **One real integration per data-backed workflow**, against a real Postgres —
  not a mock DB — because the bugs there live in SQL, migrations, and wiring.
- **A few end-to-end browser flows** over the *main* user journeys, on seeded
  data, with no LLM in the loop.

If a test wouldn't catch a class of regression we care about, we don't write it.

## Suite map

| Suite | Package | Kind | Runner | Workflow | Docker? |
|-------|---------|------|--------|----------|---------|
| client | `client/` | component / unit (jsdom) | vitest | `client.yml` | no |
| server-unit | `server/` | unit (hermetic) | vitest | `server-unit.yml` | no |
| server-integration | `server/` | integration (real Postgres) | vitest | `server-integration.yml` | **yes** |
| reviewer-core | `reviewer-core/` | unit (engine) | vitest | `reviewer-core.yml` | no |
| mcp | `mcp/` | unit + stdio process (fake API) | vitest | `mcp.yml` | no |
| e2e web | `e2e/` | browser e2e (deterministic) | agent-browser + `run.ts` | `e2e-web.yml` | yes (stack) |
| evals | `evals/` | model-backed harness evals (OpenRouter, **not hermetic**) | vitest + Agent SDK | `evals.yml` (manual only) | no |

## What each suite covers

**client** — components render and react to interaction (React Testing Library
+ jsdom). `fetch` is mocked; no API, DB, or browser. Covers the PR-review
surface (list, diff, findings, run controls) and the agent editor.

**server-unit** — the DB-free majority: adapters, prompt assembly, grounding,
repo-intel ranking & indexing, pricing, route smoke. The `typecheck` job also
runs on Windows, which doubles as the `@ast-grep/napi` prebuilt gate (install
fails there if the win32 prebuilt is missing).

**server-integration** — the `*.it.test.ts` files. Each starts a real Postgres
(pgvector) via testcontainers, builds the Fastify app, migrates + seeds, and
drives routes end-to-end: reviews + run lifecycle (incl. grounding), agents CRUD,
repo-intel symbol clamping, pulls comments, settings models. They self-skip when
Docker is unavailable.

**reviewer-core** — the pure engine: `toReview` selection, prompt construction,
and a `run` with a stubbed model → grounded findings. No DB / GitHub / FS.

**mcp** — the tools over an in-memory MCP client with a fake API, and the real stdio command
as a process. Its fixtures (`mcp/test/fixtures/`) are parsed by `mcp` and, in **server-unit**
(`test/mcp-fixtures.test.ts`), by `@devdigest/shared`, so a contract change fails there.

**e2e web** — see `e2e/README.md`. Deterministic agent-browser flows over the
main journeys (boot → PR list → PR detail; agents) against a real seeded stack.
No `chat`, no model key.

**evals** — see `evals/README.md`. Evals of the Claude Code harness itself (skills, agents,
`CLAUDE.md`), on OpenRouter with the `OPENROUTER_API_KEY` repo secret. **Disabled on PRs**: it runs
only by hand (`workflow_dispatch`), which runs every suite — `skills` (`deepseek/deepseek-chat`),
`agents` and `workflow` (`anthropic/claude-haiku-4.5`). Re-enabling its `pull_request` trigger makes it
run on PRs touching `.claude/**`, `CLAUDE.md` or `evals/**`, only for the suites
`evals/scripts/ci-detect.mjs` maps the change to.

## Running locally

```sh
# per package
cd client        && pnpm test           # + pnpm typecheck
cd reviewer-core && npm test
cd mcp           && npm test           # + npm run typecheck

# server — the unit/integration split (see note below)
cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'   # unit, no Docker
cd server && pnpm exec vitest run .it.test                      # integration, needs Docker
cd server && pnpm test                                          # both
cd server && pnpm verify:l06                                     # M6 eval pipeline check: scoring, executor,
                                                                # contract copies, smoke (skips without Docker); no model

# pr-self-review skill helper (Node built-ins only, no install; local only, no CI workflow)
node --test .claude/skills/pr-self-review/scripts/gate.test.mjs

# spec-creator write guard (Node built-ins only)
node --test .claude/skills/spec-creator/scripts/guard.test.mjs

# browser e2e (needs the full stack + agent-browser CLI)
./scripts/dev.sh
npm i -g agent-browser && agent-browser install
cd e2e && npm install && npm test
```

## Conventions

- **Integration tests end in `*.it.test.ts`.** The unit lane excludes that glob
  (`vitest run --exclude '**/*.it.test.ts'`); the integration lane selects only
  it (`vitest run .it.test`). A DB-backed test that imports `test/helpers/pg.ts`
  must use the `.it.test.ts` suffix.
- **`server/package.json` is `skip-worktree`** (a local variant diverges from the
  committed file). CI therefore invokes the split with
  `pnpm exec vitest run …` rather than relying on committed `test:unit` /
  `test:integration` scripts.
- **Unit test rules** (fixed clock, cleanup, mocks only at I/O boundaries, fake LLM
  provider, no snapshots of dynamic output, a comment before each assertion) live in the
  [`unit-testing`](.claude/skills/unit-testing/SKILL.md) skill. Load it for any regular
  `*.test.ts(x)`.
- **Server tests build the app with `buildTestApp`** from `server/test/helpers/app.ts`,
  never the production `buildApp`. `loadConfig` loads `server/.env` and the production
  secrets provider also reads `~/.devdigest/secrets.json`, so a real key could be picked up
  — and since M3 every review first calls the `review_intent` model (default OpenRouter).
  `buildTestApp` defaults `overrides.secrets` to an empty `MockSecretsProvider`, so any
  provider or GitHub client a test did not inject fails with `ConfigError`. A test that
  needs a key passes its own `secrets`; one that needs a model passes `overrides.llm`.
  `server/test/hermetic-app.test.ts` proves this and fails if any `server/test/*.test.ts`
  imports `../src/app.js` directly.
- **E2E specs are deterministic batch JSON** (`e2e/specs/*.flow.json`) using
  only `--url` / `--text` / `find` locators — never the AI `chat` command.
- **CI is path-filtered per package.** Cross-package source aliases are encoded
  in each workflow's `paths:` (e.g. `reviewer-core/**` triggers `server-unit`
  because the server type-checks against `../reviewer-core/src`).
- **`server/clones/**` is runtime data** (git-ignored) and never collected by
  any suite.
