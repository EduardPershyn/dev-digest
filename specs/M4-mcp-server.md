# DevDigest MCP server
- **Status:** draft
- **Milestone:** M4 · **Packages:** mcp (new), server (+ both `@devdigest/shared` copies)
- **Owner:** Eduard Pershyn · **Branch:** `feat/m4-mcp-server`

## Problem
DevDigest reviews can only be started and read in the studio. Claude Code should be able to run a
configured agent on a PR and answer from DevDigest's real findings, at a small context cost.

## Scope / Non-goals
In scope: a local stdio MCP server with five tools, and the API routes those tools need.

Non-goals: `list_prs` / `list_repos` (use `gh`); real blast radius (homework); HTTP transport,
auth, MCP Tasks, resources, prompts; cancelling runs from MCP; run traces; `alwaysLoad`;
paginating `listFiles` above 100 files.

## Decisions (owner, 2026-12-01)
- Separate process that calls the API on :3001; the API must be running for calls to work.
- `run_agent_on_pr` returns complete findings (one tier). `get_findings` reads past runs only.
- `get_findings` takes `run_id`, or `repo` + `pr` (+ optional `agent`).
- Disabled agents stay runnable, as in the studio dropdown: `list_agents` shows `enabled`, and the
  `run_agent_on_pr` description says to use a disabled one only when the user names it.
- A missing PR is imported if its repo is in DevDigest (the `sync` route).
- Dismissed findings are excluded and counted. Client cancellation leaves the run going.
- `get_conventions` returns accepted rules plus a pending count.

## Design

### Package `mcp/`
npm, ESM, `@modelcontextprotocol/server` 2.x, zod 4. Separate from `server/` because SDK v2 needs
zod 4. No import from other packages at runtime; `src/api.ts` validates only the fields it uses.
Drift guard: JSON fixtures in `mcp/test/fixtures/` are parsed by `mcp` schemas **and** by a
`server` test using `@devdigest/shared`.

- `src/index.ts` (`serveStdio`), `src/server.ts` (`buildServer(deps)`), `src/api.ts`,
  `src/tools/<tool>.ts`, `src/result.ts` (mapping, counts, cap), `src/errors.ts`.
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
`kind` is present only when it is not `finding` (so `scope_notice` stays visible).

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

## Acceptance criteria
- [ ] AC-1 The stdio server starts without the API and lists exactly five tools —
  `cd mcp && npm test`
- [ ] AC-2 Each tool has a description saying when to call it, a flat schema and the annotations
  above — `cd mcp && npm test`
- [ ] AC-3 `run_agent_on_pr` syncs, starts or joins one run, waits, and returns stored findings —
  `cd mcp && npm test`
- [ ] AC-4 Failed, cancelled and review-less runs are errors; unknown repo / PR / agent,
  ambiguous agent and unreachable API each name a next step — `cd mcp && npm test`
- [ ] AC-5 `get_findings` works by `run_id` and by `repo` + `pr`, and starts nothing —
  `cd mcp && npm test`
- [ ] AC-6 New routes are workspace-scoped; lookup makes no GitHub call; sync moves `head_sha` —
  `cd server && pnpm exec vitest run mcp-routes.it`
- [ ] AC-7 Inspector CLI lists the tools and calls `list_agents` against the dev stack —
  `cd mcp && npm run inspect`
- [ ] AC-8 *(manual)* Claude Code, "Review PR #3 … Security Reviewer … critical findings?":
  `list_agents` → `run_agent_on_pr`, and the answer matches the studio. In a new chat, "what did it
  find last time?" uses `get_findings` with no new run. `/context` shows the tools deferred.

## Steps
### 1 [ ] Add the run-by-id route
- Files: `server/src/vendor/shared/contracts/review-api.ts`, `client/src/vendor/shared/contracts/review-api.ts`,
  `server/src/modules/reviews/{routes,service,ports,repository}.ts`, `…/reviews/repository/{run,review}.repo.ts` (change),
  `server/test/mcp-routes.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod
- Do: `RunResult`; `ReviewStore.getRun(workspaceId, runId)` and `reviewForRun(workspaceId, runId)`
  (`kind: 'review'`); `ReviewService.getRun`. Tests: done, running, other workspace 404.
- Check: `cd server && pnpm exec vitest run mcp-routes.it && pnpm typecheck && pnpm lint:arch && cd ../client && pnpm typecheck`

### 2 [ ] Add PR lookup and sync routes
- Files: `server/src/modules/pulls/{routes,service,ports,repository}.ts` (change), `server/test/mcp-routes.it.test.ts` (change)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, security
- Do: `PullsStore.getPullByNumber(workspaceId, repoId, number)`; `PullsService.byNumber` and
  `syncOne`. Tests: lookup makes no GitHub call; sync imports a missing PR and moves `head_sha`;
  each GitHub failure case above.
- Check: `cd server && pnpm exec vitest run mcp-routes.it && pnpm typecheck && pnpm lint:arch`

### 3 [ ] Create the mcp package and API client
- Files: `mcp/{package.json,package-lock.json,tsconfig.json,vitest.config.ts}`, `mcp/src/{api,errors}.ts`,
  `mcp/test/{api.test.ts,fixtures/*.json}`, `server/test/mcp-fixtures.test.ts` (new)
- Skills: zod, security, typescript-expert
- Do: typed `fetch` client with loopback check, timeout, and API-unreachable / `ApiError` mapping;
  fixtures for agents, repos, pull, sync, runs, run result, conventions.
- Check: `cd mcp && npm test && npm run typecheck && cd ../server && pnpm exec vitest run mcp-fixtures`

### 4 [ ] Add the read tools and stdio entry
- Files: `mcp/src/{index,server,result}.ts`, `mcp/src/tools/{list-agents,get-findings,get-conventions,get-blast-radius}.ts`,
  `mcp/test/{tools,stdio}.test.ts` (new)
- Skills: zod, typescript-expert
- Do: four tools plus 2–3 sentences of server instructions. Tools tested over `InMemoryTransport`
  with a fake API; `stdio.test.ts` spawns the real command and checks stdout is MCP only.
- Check: `cd mcp && npm test && npm run typecheck`

### 5 [ ] Add run_agent_on_pr
- Files: `mcp/src/tools/run-agent-on-pr.ts`, `mcp/test/run-agent-on-pr.test.ts` (new), `mcp/src/server.ts` (change)
- Skills: zod, typescript-expert
- Do: the flow above; inject clock and poll interval. Tests: done, joined run, failed, cancelled, no
  review, wait cap, client cancel, `synced: false`, named disabled agent runs, ambiguous agent; five tools listed.
- Check: `cd mcp && npm test && npm run typecheck`

### 6 [ ] Wire launch, Inspector, CI and the repo map
- Files: `.mcp.json`, `mcp/scripts/inspect.sh`, `.github/workflows/mcp.yml`,
  `mcp/{CLAUDE.md,README.md,INSIGHTS.md,docs/README.md,specs/README.md}` (new), `mcp/package.json`,
  `CLAUDE.md`, `.github/workflows/server-unit.yml` (change)
- Skills: security
- Do: `npm run inspect` runs Inspector CLI `tools/list` and `list_agents` and exits non-zero on an
  error. `server-unit.yml` also triggers on `mcp/test/fixtures/**`. The main session edits `CLAUDE.md`.
- Check: `cd mcp && npm run inspect` (API running) `&& claude mcp get devdigest`

### 7 [ ] Update insights
- Do: `mcp/INSIGHTS.md`, and `server/INSIGHTS.md` for `head_sha` (`engineering-insights` skill).

## Open questions
None.
