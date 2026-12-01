# Blast Radius
- **Status:** draft
- **Milestone:** M4 · **Packages:** server, client (+ both `@devdigest/shared` copies), mcp, e2e
- **Owner:** Eduard Pershyn · **Branch:** `feat/m4-blast-radius`

A reviewer sees the diff but not what else in the repository it can affect. The repo-intel index
already knows: show it on the PR page and through `get_blast_radius`.

## Requirements
From the homework brief; P1/P2/P3 are its priorities. Dates mark the owner's decisions.
- R1 (P1) The PR page has a Blast Radius block on the Overview tab.
- R2 (P1) A summary at its top: number of changed symbols, callers, endpoints and cron jobs.
- R3 (P1) Each changed symbol shows its callers as `file:line`, with the endpoints and crons that
  depend on it below them.
- R4 (P1) A PR that changes a shared helper shows at least two real callers and one HTTP endpoint.
- R5 (P1) A `file:line` link opens that exact line on GitHub.
- R6 (P1) No callers: a clear message. Incomplete index: a separate status with the reason.
- R7 (P1) `get_blast_radius` returns the same map as the block, from the same route.
- R8 (P1) An open PR with a description and a 1–3 min demo video.
- R9 (P2) `GET /pulls/:id/blast` in `server/src/modules/blast/` reads the stored index once; AST and
  import graph are not rebuilt, and the log shows it.
- R10 (P2) The response is validated against the `BlastRadius` contract.
- R11 (P2) Flat `callers` → grouped `downstream` (by `viaSymbol`; endpoints and crons from
  `factsByFile` of its callers' files) has a unit test.
- R12 (P2) No LLM call; `summary` is a string of counts.
- R13 (P2) The file that declares a symbol is not among its callers.
- R14 (P2) Limits come from `constants.ts`: 20 callers per symbol, depth 2. 2026-12-01: endpoints come
  from direct callers' files only, so the map traverses nothing.
- R15 (P2) `degraded` and `reason` reach the UI and the tool.
- R16 (P2) `get_blast_radius` follows the M4 lab rules: short description saying when to call it, flat
  schema, concise response, useful error for an unknown PR, `readOnlyHint: true`.
- R17 (P2) The PR description says which agent did what. 2026-12-01: the repo flow (`plan-spec` →
  `implement-spec` → `reviewer`) replaces planner → implementer → (architecture-reviewer ∥
  plan-verifier); the description maps one to the other.
- R18 (P3) Symbols expand and collapse.
- R19 (P3) Crons are separate from endpoints.
- R20 (P3) Symbols are sorted by `rank`, most important first.
- R21 (P3) A button next to the incomplete-index status triggers `POST /repos/:id/resync`.
- R22 (P3) UI labels come from `client/messages/en/blast.json`.
- R23 (P3) Graph view with a Tree / Graph toggle.
- R24 (P3) "Prior PRs touching these files".
- R25 2026-12-01: test files stay in the caller list but contribute no endpoints or crons.

## Scope
- In: R1–R22, R25 — route, block, MCP tool, and the facade fixes they need.
- Out: R23, R24 — optional; the owner took only the cheap P3 items (2026-12-01).
- Out: part of R14, depth-2 traversal (`BFS_DEPTH`) — direct callers only (2026-12-01).

## Design

### Facade (`repo-intel`) **[P]**
The brief treats `getBlastRadius` as finished. Reading it showed gaps that break P1/P2; fix them there.

| Today | Change |
|---|---|
| A `partial` index returns `degraded: false` | `degraded: true`, `reason: 'index_partial'` (early return too) |
| Fallback reason is always `no_data` | `flag_off` when disabled, else `state.degradedReason ?? 'no_data'` |
| `slice(0, MAX_CALLERS_PER_SYMBOL)` over all callers | cap per `viaSymbol`, after the rank sort |
| Fallback returns no `factsByFile` | fill it with the `parser.extractEndpoints` / `extractCrons` it can run on the content it already reads |
| Caller lines have no commit | `BlastResult.indexedSha?` (`lastIndexedSha`, if not empty) and `source: 'index' \| 'fallback'` |

Indexing, pipeline and tables do not change, so no migration. The fallback (no usable index) still
parses the clone; that is existing behaviour.

### Contract (`review-api.ts`, both copies)
`BlastDegradedReason` = the five reasons. `BlastRadiusResponse = BlastRadius.extend({ degraded: boolean,
reason: BlastDegradedReason | null, indexed_sha: string | null, changed_files: int })`.
`BlastRadius` in `brief.ts` does not change (`PrBrief` uses it).

### Route
`GET /pulls/:id/blast`, `response: { 200: BlastRadiusResponse }`, workspace-scoped, 404 otherwise.
- Ports: `BlastSource` (`getPull`, `getPrFiles`, from `container.reviewRepo`) and
  `Pick<RepoIntel, 'getBlastRadius'>` (type from `repo-intel/types.ts`). No LLM, git or GitHub port.
- `helpers.ts` `toBlastRadius(result)`, pure. Groups by `viaSymbol` in the order of the rank-sorted
  callers (= R20); only symbols with callers are in `downstream`. Drops a caller whose file declares
  `viaSymbol`. Endpoints and crons are deduplicated, and skipped for files that match the `tests`
  entry of `ROLE_RULES` (`smart-diff/constants.ts`).
- Counts: callers = listed rows; endpoints and crons = distinct over all groups. `summary`:
  `2 changed symbols · 6 callers · 3 endpoints · 1 cron`.
- No stored `pr_files` (the PR's detail was never loaded): the facade is not called; `changed_files: 0`,
  empty map, `degraded: false`, a summary that says so **[P]**. Otherwise the facade is called once.
- One info log per request: `{ prId, files, symbols, callers, source, degraded, reason, indexedSha, ms }`.

### UI
`_components/BlastRadius/` on the Overview tab, above the description **[P]** (always visible, also
without a description). Intent stays on Agent runs (M3).
- Hook `useBlastRadius(prId)` and `blastKeys` in `client/src/lib/hooks/blast.ts`.
- Stats row (icons Code, CornerDownRight, Globe, Clock), then one collapsible row per group:
  a `<button aria-expanded>` with symbol and caller count; callers as `MonoLink` + caller name;
  endpoint chips; cron chips on their own line. The first 5 groups start open **[P]**.
- Link: `githubBlobUrl(repoFullName, indexed_sha ?? default_branch, file, line)`. Not the PR head: the
  lines belong to the indexed commit of the default branch. No `repoFullName` → plain text.
- States: loading · error with retry · `changed_files: 0` · no changed symbols in the index ·
  `noDownstream` (worded differently when degraded) · list, plus a line counting symbols without
  callers. `degraded` adds a `role="status"` line with the reason above any of these.
- Resync button beside it, hidden for `flag_off`. `useBlastResync(repoId, prId)`: POST, poll index-state
  until `updatedAt` moves or 60 s pass, then invalidate the blast query **[P]**. An index can stay
  `partial` after it; the status then simply remains.
- Every label is in `blast.json`; counts use ICU plurals ("1 caller"). `view.*` and `graph.*` stay unused.

### MCP
`get_blast_radius(repo, pr)`: `findRepo` → `getPull` → `ReadApi.getBlast(pullId)`. GET only.
Output: `summary`, `changed_symbols` (count), `downstream[]: { symbol, callers: ["file:line (name)"],
endpoints_affected, crons_affected }`, `omitted_symbols`, `degraded`, `reason`, `note?`. Route order; at
most 50 groups **[P]**. `note` when degraded: callers may be missing, do not report "no impact".
Unknown repo or PR, and `changed_files: 0`, are errors that name a next step. The description
says the map is of the indexed default branch. List plus instructions stays ≤ 8,000 characters.

## Steps
### 1 [ ] Fix the blast facade
- Files: `server/src/modules/repo-intel/{service,types}.ts` (change), `server/test/repo-intel-blast.test.ts` (new)
- Skills: onion-architecture
- Do: the table in Design. Tests with a fake store: full, partial (also with no symbols), flag off,
  failed state, no state; 25 callers of `a` and 3 of `b` → `MAX_CALLERS_PER_SYMBOL` and 3; fallback
  `factsByFile`; on the index path `codeIndex` and `parser` throw if called.
- Check: `cd server && pnpm exec vitest run repo-intel && pnpm typecheck && pnpm lint:arch`

### 2 [ ] Add the contract, the blast module and its route
- Files: `server/src/vendor/shared/contracts/review-api.ts`, `client/src/vendor/shared/contracts/review-api.ts`,
  `server/src/modules/index.ts` (change), `server/src/modules/blast/{routes,service,ports,helpers}.ts`,
  `server/test/{blast-map.test,blast-service.test,blast.it.test}.ts` (new)
- Skills: onion-architecture, fastify-best-practices, zod, security
- Do: Design → Contract and Route. `blast-map`: grouping, rank order, dedupe, own file dropped, test
  files (R25), no `factsByFile`, counts and singular/plural. `blast-service`: facade called once,
  degraded + reason kept, no files, the log line, 404. `blast.it`: seeded index rows → two callers and
  an endpoint, response parses, partial index, unindexed repo, other workspace 404, zero model calls.
- Check: `cd server && pnpm exec vitest run blast && pnpm typecheck && pnpm lint:arch && cd ../client && pnpm typecheck`

### 3 [ ] Implement get_blast_radius
- Files: `mcp/src/{api,server}.ts`, `mcp/src/tools/get-blast-radius.ts`, `mcp/test/{tools,run-agent-on-pr}.test.ts`,
  `mcp/test/fake-api.ts`, `server/test/mcp-fixtures.test.ts` (change), `mcp/test/fixtures/blast.json` (new)
- Skills: zod
- Do: Design → MCP; replace the stub tests. Tests: the map equals the fixture, exact keys, degraded
  note, 51 groups → 50 + `omitted_symbols: 1`, unknown repo / PR, no changed files, output schema,
  GET only.
- Check: `cd mcp && npm test && npm run typecheck && cd ../server && pnpm exec vitest run mcp-fixtures`

### 4 [ ] Show the block on the Overview tab
- Files: `client/src/lib/hooks/blast.ts`, `…/pulls/[number]/_components/BlastRadius/{BlastRadius.tsx,BlastRadius.test.tsx,helpers.ts,constants.ts,styles.ts,index.ts}`
  (new), `…/_components/OverviewTab/OverviewTab.tsx`, `…/_components/PrDetailView/PrDetailView.tsx`,
  `client/messages/en/blast.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, react-testing-library
- Do: Design → UI without the resync button. Tests over a stubbed `fetch`: stats, groups, exact link
  href with `indexed_sha` and with the default branch, collapse, crons apart from endpoints, every state.
- Check: `cd client && pnpm exec vitest run BlastRadius && pnpm typecheck && pnpm test`

### 5 [ ] Add the resync button
- Files: `client/src/lib/hooks/blast.ts`, `…/_components/BlastRadius/{BlastRadius.tsx,BlastRadius.test.tsx}`,
  `client/messages/en/blast.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, next-best-practices, react-testing-library
- Do: `useBlastResync`. Tests: POST sent and map refetched once `updatedAt` moves; timeout message;
  POST error; hidden for `flag_off`.
- Check: `cd client && pnpm exec vitest run BlastRadius && pnpm typecheck && pnpm test`

### 6 [ ] Add the browser flow
- Files: `e2e/specs/12-blast-radius.flow.json` (new), `e2e/specs/README.md` (change)
- Skills: —
- Do: seeded PR #482 (repo without a clone): the Overview tab shows the block with the incomplete-index
  status and its reason. Wait only for text that is not upper-cased by CSS (`e2e/INSIGHTS.md`).
- Check: `./scripts/e2e.sh`

## Acceptance criteria
- AC-1 The Overview tab renders the block, also for a PR without a description (covers R1) —
  `cd client && pnpm exec vitest run BlastRadius` and `./scripts/e2e.sh`
- AC-2 The stats row shows symbols, callers, endpoints and crons; the numbers equal the list's, and
  `summary` has the same ones (covers R2, R12) — `cd client && pnpm exec vitest run BlastRadius && cd ../server && pnpm exec vitest run blast-map`
- AC-3 Each group lists `file:line` callers, then endpoint chips, then cron chips apart from them; it
  collapses and expands (covers R3, R18, R19) — `cd client && pnpm exec vitest run BlastRadius`
- AC-4 Seeded index rows of a shared helper give two callers in two files and one endpoint through
  the route (covers R4) — `cd server && pnpm exec vitest run blast.it`
- AC-5 The link is `…/blob/<indexed_sha>/<file>#L<line>`, or the default branch without an indexed
  sha, in a new tab (covers R5) — `cd client && pnpm exec vitest run BlastRadius`
- AC-6 No callers, no changed symbols, no stored files and a failed request each show their own message;
  a degraded map shows a separate status with its reason and never claims there are no callers
  (covers R6, R15) — `cd client && pnpm exec vitest run BlastRadius`
- AC-7 The facade's `degraded` and reason reach the response unchanged: `index_partial`, `flag_off`,
  `index_failed`, `no_data` (covers R15) — `cd server && pnpm exec vitest run repo-intel-blast blast-service blast.it`
- AC-8 The route calls the facade once; on an indexed repo neither `codeIndex` nor the parser runs, and
  one log line says `source: 'index'` (covers R9) — `cd server && pnpm exec vitest run repo-intel-blast blast-service`
- AC-9 The route serialises through `BlastRadiusResponse`, whose `BlastRadius` part is unchanged; another
  workspace's PR is a 404; both contract copies are identical (covers R9, R10) —
  `cd server && pnpm exec vitest run blast.it contracts && diff src/vendor/shared/contracts/review-api.ts ../client/src/vendor/shared/contracts/review-api.ts && git diff --quiet main -- src/vendor/shared/contracts/brief.ts`
- AC-10 `toBlastRadius` groups by `viaSymbol`, sorts by rank, drops the declaring file, and takes no
  endpoints or crons from test files, which stay listed (covers R11, R13, R20, R25) — `cd server && pnpm exec vitest run blast-map`
- AC-11 The module has no LLM port and a request makes zero model calls (covers R12) —
  `cd server && pnpm exec vitest run blast.it && pnpm lint:arch`
- AC-12 Each symbol keeps at most `MAX_CALLERS_PER_SYMBOL` callers, the test imports the constant, and
  no limit is written in `modules/blast` or `client/` (covers R14) —
  `cd server && pnpm exec vitest run repo-intel-blast`, and inspect the diff
- AC-13 `get_blast_radius` returns the route's symbols, callers, endpoints, crons, `degraded` and `reason`,
  sends only GETs, and warns against "no impact" when degraded (covers R7, R15, R16) — `cd mcp && npm test`
- AC-14 Its description says when to call it, the schema is flat, `readOnlyHint` is true, unknown repo
  and PR errors name a next step, list plus instructions ≤ 8,000 characters (covers R16) — `cd mcp && npm test`
- AC-15 The resync button sends `POST /repos/:id/resync` and the map is refetched when the index moves
  (covers R21) — `cd client && pnpm exec vitest run BlastRadius`
- AC-16 No user-visible text is hardcoded in the component (covers R22) — inspect `BlastRadius.tsx`
- AC-17 *(manual)* After a resync of `EduardPershyn/dev-digest` (`status: full`), a PR that changes
  `server/src/modules/settings/helpers.ts` or `_shared/context.ts` shows two callers and an endpoint, a link
  opens the line on GitHub, and Claude Code's `get_blast_radius` gives the same map
  (covers R4, R5, R7). The files the brief suggests give no endpoint with direct callers.
- AC-18 *(manual)* PR with description, agent mapping and demo video, including a `no_data` case
  (PR #482) (covers R8, R17). Its base must already contain the M4 MCP server: GitHub `main` was 7
  commits behind local `main` on 2026-12-01.

## Open questions
None.

## Later
- Graph view (R23) and Prior PRs (R24).
- Endpoints through importers up to `BFS_DEPTH`.
- Show when a symbol's callers were cut at the limit.
- Two changed files that declare the same name share one group (`viaSymbol` has no file).
- `POST /repos/:id/resync` does not check that the repo is in the caller's workspace (existing).
- Seed index rows for PR #482, so e2e can show a filled map.

## Open findings
None.
