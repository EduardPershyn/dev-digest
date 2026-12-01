# DevDigest MCP server
- **Status:** done
- **Milestone:** M4 · **Packages:** mcp (new), server (+ both `@devdigest/shared` copies)
- **Owner:** Eduard Pershyn · **Branch:** `feat/m4-mcp-server`

DevDigest reviews can only be started and read in the studio. Claude Code should be able to run a
configured agent on a PR and answer from DevDigest's real findings, at a small context cost.

## Requirements
Dates mark the owner's later decisions.
- R1 A local TypeScript MCP server over `stdio`. It is a separate process that calls the API on
  :3001; the API must be running for calls to work (2026-12-01).
- R2 `list_agents` returns the review agents configured in DevDigest, with valid ids. Disabled
  agents are listed with `enabled` (2026-12-01).
- R3 `run_agent_on_pr(repo, pr, agent)` starts a run, waits, and returns the result once it is
  complete. It is the only tool that writes. 2026-12-01: it returns complete findings (one tier);
  a missing PR is imported if its repo is in DevDigest; disabled agents stay runnable, as in the
  studio dropdown, but only when the user names one; client cancellation leaves the run going.
- R4 `get_findings` returns a concise, structured verdict for a run that is already completed.
  2026-12-01: it takes `run_id`, or `repo` + `pr` (+ optional `agent`), and reads past runs only;
  dismissed findings are excluded and counted.
- R5 `get_conventions` returns the repository conventions from L02: accepted rules plus a pending
  count (2026-12-01).
- R6 `get_blast_radius` is an honest stub; its implementation is homework.
- R7 A separate launch command, independent of the main DevDigest scripts.
- R8 Verified with MCP Inspector, then connected to Claude Code.
- R9 No `list_prs` or `list_repos`.
- R10 Each tool's short description explains when to call it.
- R11 Each tool's arguments have a clear, flat schema.
- R12 Each response is structured, with only the needed fields.
- R13 Errors suggest a useful next step.
- R14 Read-only tools have `readOnlyHint: true`.
- R15 The domain code enforces the actual permissions and capabilities.
- R16 "Review PR #3 … using the Security Reviewer agent … any critical findings?" is answered with
  actual DevDigest findings, never invented ones. The brief's sequence was `list_agents` →
  `run_agent_on_pr` → `get_findings`; since `run_agent_on_pr` returns complete findings (R3),
  `get_findings` is not part of it (2026-12-01).
- R17 Low context cost when a new chat starts: the serialized tool list plus the server
  instructions is at most 8,000 characters (2026-12-01).

## Scope
- In: R1–R17 — five MCP tools over stdio, and the API routes they need.
- Out: part of R6, real blast radius — homework.
- Out: HTTP transport, auth, MCP Tasks, resources, prompts, cancelling runs from MCP, run traces,
  `alwaysLoad`, paginating `listFiles` above 100 files — not asked for.

## Design

### Package `mcp/`
npm, ESM. Dependencies: `@modelcontextprotocol/server` 2.x, zod 4 (^4.2), `tsx`; dev:
`@modelcontextprotocol/client` 2.x (tests), `typescript`, `vitest` 2, `@types/node`. Inspector is not
a dependency: `inspect.sh` runs `npx --yes @modelcontextprotocol/inspector@2.17.0 --cli` (needs Node
≥ 22.23.4) **[P]**. Separate from `server/` because SDK v2 needs zod 4. No import from other
packages at runtime; `src/api.ts` validates only the fields it uses.
Drift guard: JSON fixtures in `mcp/test/fixtures/` are parsed by `mcp` schemas **and** by a
`server` test using `@devdigest/shared`.

- `src/index.ts` (`serveStdio`), `src/server.ts` (`buildServer(deps)`), `src/api.ts`,
  `src/tools/<tool>.ts`, `src/result.ts` (mapping, counts, cap), `src/errors.ts`.
- `api.ts` exports two clients: `ReadApi` (GET only) and `RunApi` (`ReadApi` plus the two POSTs, `sync`
  and `review`). Read-only tools receive only `ReadApi`; `run_agent_on_pr` receives `RunApi` **[P]**.
- stdout carries only MCP messages; logs go to stderr. No secrets, no DB.
- Env: `DEVDIGEST_API_URL` (default `http://127.0.0.1:3001`, loopback hosts only),
  `DEVDIGEST_MCP_WAIT_MS` (default 600000).
- Launch: `mcp/node_modules/.bin/tsx mcp/src/index.ts` (`npm run` prints to stdout; `node --import
  tsx` resolves from the cwd). `.mcp.json` uses `${CLAUDE_PROJECT_DIR:-.}` and `timeout: 900000`.

### Tools
Success: data in `structuredContent` (the SDK mirrors it as text), plus `outputSchema`. Errors:
`isError: true` with everything in the text: what failed and the next step. Claude Code shows the
model only `structuredContent` on success and only text on errors. No schema-root unions; flat args.

| Tool | Args | Result | Annotations |
|---|---|---|---|
| `list_agents` | — | `agents[]: {id, name, description, enabled}` | readOnly, closed-world |
| `run_agent_on_pr` | `repo`, `pr`, `agent` | `RunOutput` | not readOnly, not destructive, not idempotent, open-world |
| `get_findings` | `run_id?`, `repo?`, `pr?`, `agent?`, `min_severity?` | `RunOutput` | readOnly, closed-world |
| `get_conventions` | `repo` | `conventions[]: {rule, category, evidence}`, `pending` | readOnly, closed-world |
| `get_blast_radius` | `repo`, `pr` | always an error: not implemented, draw no conclusion | readOnly, closed-world |

`RunOutput`: `run_id`, `status` (`done`/`running`), `agent`, `verdict`, `score`, `summary`,
`counts` per severity, `findings[]: {severity, category, title, file, lines, rationale,
suggestion?, kind?}`, `omitted`, `dismissed`, `note?`. Most severe first, at most 20; `counts`
are taken before `min_severity` and the cap. Dismissed findings are excluded and counted.
`omitted` counts only findings the cap dropped **[P]**. `kind` is present only when it is not `finding`
(so `scope_notice` stays visible).

`agent` matches a name (case-insensitive) or id; names are not unique, so an ambiguous name is an
error that lists the ids. `repo` is `owner/name`, case-insensitive.

`run_agent_on_pr`: resolve repo + agent → sync PR → join an active run of that agent on that PR,
else start one → poll `GET /runs/:id` every 3 s (the 120/min limit is shared with the studio),
sending progress when the client asked for it. At the wait cap: `status: running` + `note` to use
`get_findings`. If GitHub was unreachable, `note` says the stored head was reviewed. Client
cancellation stops polling but leaves the run going.

Never an empty "clean" result: `failed`, `cancelled`, or `done` without a stored review is an error.

`get_findings` by PR: latest `done` run (of `agent` if given). None done: a running one returns
`status: running`; otherwise an error pointing to `run_agent_on_pr`. A newer failed or running
run is mentioned in `note`.

### API (server)
- `GET /runs/:id` → `RunResult` = `RunSummary` + `pr_id` + `review: ReviewRecord | null`
  (`review-api.ts`, both copies). Workspace-scoped; 404 otherwise.
- `GET /repos/:id/pulls/:number` → `PrMeta` from the DB only, no GitHub call. 404 if not stored.
- `POST /repos/:id/pulls/:number/sync` → `{ pull: PrMeta, synced: boolean }`. Fetches that PR and
  runs `upsertFromGitHub` + `saveDetail`. Needed because `GET /pulls/:id` does not update
  `head_sha`. GitHub unavailable: stored PR → `synced: false`; not stored → 502. GitHub 404 → 404.

## Steps
### 1 [x] Add the run-by-id route
- Files: `server/src/vendor/shared/contracts/review-api.ts`, `client/src/vendor/shared/contracts/review-api.ts`,
  `server/src/modules/reviews/{routes,service,ports,repository}.ts`, `…/reviews/repository/{run,review}.repo.ts` (change),
  `server/test/mcp-routes.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod
- Do: `RunResult`; `ReviewStore.getRun(workspaceId, runId)` and `reviewForRun(workspaceId, runId)`
  (`kind: 'review'`); `ReviewService.getRun`. Tests: done, running, other workspace 404; `POST
  /pulls/:id/review` with another workspace's PR or agent is a 404 and creates no run.
- Check: `cd server && pnpm exec vitest run mcp-routes.it && pnpm typecheck && pnpm lint:arch && cd ../client && pnpm typecheck`

### 2 [x] Add PR lookup and sync routes
- Files: `server/src/modules/pulls/{routes,service,ports,repository}.ts` (change), `server/test/mcp-routes.it.test.ts` (change)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, security
- Do: `PullsStore.getPullByNumber(workspaceId, repoId, number)`; `PullsService.byNumber` and
  `syncOne`. Tests: other workspace 404 on both routes; lookup makes no GitHub call; sync imports a
  missing PR and moves `head_sha`; each GitHub failure case above.
- Check: `cd server && pnpm exec vitest run mcp-routes.it && pnpm typecheck && pnpm lint:arch`

### 3 [x] Create the mcp package and API client
- Files: `mcp/{package.json,package-lock.json,tsconfig.json,vitest.config.ts}`, `mcp/src/{api,errors}.ts`,
  `mcp/test/{api.test.ts,fixtures/*.json}`, `server/test/mcp-fixtures.test.ts` (new)
- Skills: zod, security, typescript-expert
- Do: typed `fetch` clients `ReadApi` and `RunApi` with loopback check, timeout, and API-unreachable /
  `ApiError` mapping; tests record every request method; fixtures for agents, repos, pull, sync,
  runs, run result, conventions.
- Check: `cd mcp && npm test && npm run typecheck && cd ../server && pnpm exec vitest run mcp-fixtures`

### 4 [x] Add the read tools and stdio entry
- Files: `mcp/src/{index,server,result}.ts`, `mcp/src/tools/{list-agents,get-findings,get-conventions,get-blast-radius}.ts`,
  `mcp/test/{tools,stdio}.test.ts` (new)
- Skills: zod, typescript-expert
- Do: four tools plus 2–3 sentences of server instructions. Tools tested over `InMemoryTransport`
  with a fake API: GET only (none for `get_blast_radius`); `get_findings` by `run_id`, by `repo` + `pr`,
  none done, `min_severity`, missing arguments; 25 findings → 20 most severe first, `omitted: 5`, `counts`
  over 25, dismissed only counted; exact result keys; accepted conventions and `pending`; unknown repo,
  PR and agent errors name a next step. `stdio.test.ts` spawns the real command and checks stdout is MCP only.
- Check: `cd mcp && npm test && npm run typecheck`

### 5 [x] Add run_agent_on_pr
- Files: `mcp/src/tools/run-agent-on-pr.ts`, `mcp/test/run-agent-on-pr.test.ts` (new), `mcp/src/server.ts` (change)
- Skills: zod, typescript-expert
- Do: the flow above; inject clock and poll interval. Tests: done, joined run, failed, cancelled, no
  review, wait cap, client cancel, `synced: false`, named disabled agent runs, ambiguous agent,
  a disabled agent's id from `list_agents`, unknown repo / PR / agent, only the two POSTs; exactly five tools
  listed, each with a description, flat schema and the annotations in Design; the disabled-agent rule in
  `run_agent_on_pr`'s description; tool list plus instructions ≤ 8,000 characters.
- Check: `cd mcp && npm test && npm run typecheck`

### 6 [x] Wire launch, Inspector, CI and the repo map
- Files: `.mcp.json`, `mcp/scripts/inspect.sh`, `.github/workflows/mcp.yml`,
  `mcp/{CLAUDE.md,README.md,INSIGHTS.md,docs/README.md,specs/README.md}` (new), `mcp/package.json`,
  `mcp/test/stdio.test.ts`, `CLAUDE.md`, `TESTING.md`, `.github/workflows/server-unit.yml`,
  `.claude/skills/pr-self-review/scripts/lib/checks.mjs`,
  `.claude/skills/pr-self-review/scripts/gate.test.mjs` (change)
- Skills: security
- Do: `npm run inspect` runs Inspector CLI `tools/list` and `list_agents` and exits non-zero on an
  error. `stdio.test.ts` also spawns the `.mcp.json` command from another cwd. `server-unit.yml` also
  triggers on `mcp/test/fixtures/**`. `checks.mjs`: `mcp` in `PACKAGES` (`npm run typecheck`), with a
  test. `CLAUDE.md` gets the module and npm/zod 4 notes but stays within 45 lines. `TESTING.md`: suite row.
- Check: `cd mcp && npm test && npm run inspect` (API running) `&& claude mcp get devdigest && cd .. && node --test .claude/skills/pr-self-review/scripts/gate.test.mjs && [ "$(wc -l < CLAUDE.md)" -le 45 ]`

## Acceptance criteria
- AC-1 The stdio server starts without the API and lists exactly the five tools; stdout carries
  only MCP messages (covers R1, R9) — `cd mcp && npm test`
- AC-2 Each tool has a description saying when to call it, a flat input schema (no nested object, no
  union at the root) and the annotations in Design; `run_agent_on_pr`'s says to use a disabled agent
  only when the user names it (covers R3, R10, R11, R14) — `cd mcp && npm test`
- AC-3 `run_agent_on_pr` syncs, starts or joins one run, waits, and returns the stored review's
  findings and no others; a client cancel stops polling and sends no cancel request
  (covers R3, R16) — `cd mcp && npm test`
- AC-4 Failed, cancelled and review-less runs are errors, never an empty result; unknown repo / PR /
  agent, ambiguous agent, missing arguments and an unreachable API each name a next step
  (covers R13, R16) — `cd mcp && npm test`
- AC-5 `get_findings` works by `run_id` and by `repo` + `pr`, and starts nothing (covers R4) —
  `cd mcp && npm test`
- AC-6 `list_agents` returns every agent of the API, disabled ones included, with the API's ids; each id
  is accepted by `run_agent_on_pr` (covers R2) — `cd mcp && npm test`
- AC-7 `get_conventions` returns accepted rules only, plus the pending count (covers R5) —
  `cd mcp && npm test`
- AC-8 `get_blast_radius` always returns an error saying it is not implemented and that no conclusion
  may be drawn, and calls no API (covers R6) — `cd mcp && npm test`
- AC-9 A run with 25 findings returns 20, most severe first, `omitted: 5` and `counts` over all 25;
  every result has exactly the fields in Design, and dismissed findings are only counted
  (covers R4, R12) — `cd mcp && npm test`
- AC-10 The four read-only tools send only GET requests; `run_agent_on_pr` sends no write except
  `sync` and `review`; a non-loopback `DEVDIGEST_API_URL` is refused (covers R3, R15) —
  `cd mcp && npm test`
- AC-11 The API enforces access itself: the new routes return 404 for another workspace's run, repo or
  PR; starting a review with another workspace's PR or agent is a 404 that creates no run; lookup makes
  no GitHub call; sync moves `head_sha` (covers R3, R15) —
  `cd server && pnpm exec vitest run mcp-routes.it`
- AC-12 The serialized `tools/list` result plus the server instructions is at most 8,000 characters
  (covers R17) — `cd mcp && npm test`
- AC-13 The command in `.mcp.json` starts the server from any directory, and `scripts/` is unchanged
  (covers R7) — `cd mcp && npm test && git diff --quiet main -- ../scripts`
- AC-14 Inspector CLI lists the tools and calls `list_agents` against the dev stack (covers R8) —
  `cd mcp && npm run inspect`
- AC-15 *(manual)* Claude Code, "Review PR #3 … Security Reviewer … critical findings?":
  `list_agents` → `run_agent_on_pr`, and the answer matches the studio. In a new chat, "what did it
  find last time?" uses `get_findings` with no new run. `/context` shows the tools deferred.
  The five descriptions say when to call each tool (covers R8, R10, R16, R17)

## Open questions
None.

## Later
- Real `get_blast_radius` (homework, R6).
- `mcp` in the module list of the `engineering-insights` skill (flow frozen until M4 is done).

## Open findings
- [-] F1.3 scope: test helper not in Files — `mcp/test/fake-api.ts`. Rejected: test-only, shared by the two
  tool test files instead of copied into both; no dependency, route, contract or runtime code.
