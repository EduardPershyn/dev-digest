# Plan: Multi-Agent Review — pick agents, group their findings, compare them live
<!-- Written by implementation-planner once the Specification is approved. Status stays in the spec's
     header and the index. -->
- **Spec:** [multi-agent-review.md](multi-agent-review.md) · SPEC-04
- **Workflow:** multi-agent — lanes: `main` (step 1), `server` (steps 2–4), `client` (steps 5–8)

Owner decisions (2026-12-15, planning): multi-agent; grouping by fixed order, first fit (RV-1);
a request that resolves to no agent creates no parent and returns `multi_agent_run_id: null`
(RV-2); `agentIds` = UUIDs, 1–50, de-duplicated, and it wins over `agentId` / `all` (RV-3).

## Design

### Contracts — both `@devdigest/shared` copies, byte-identical
`contracts/observability.ts`, `contracts/platform.ts` and `contracts/review-api.ts` are byte-identical
in the two copies today. A new server test compares the three files as text (root INSIGHTS
2026-12-10), so they stay identical.
- `platform.ts` `RunRequest` + `agentIds: z.array(z.string().uuid()).min(1).max(50).optional()`.
  `agentId` and `all` are unchanged (AC-13).
- `review-api.ts` `ReviewRunResponse` + `multi_agent_run_id: z.string().nullable()` (null only
  when no run was created, RV-2). The MCP `StartedRuns` schema is non-strict and ignores it.
- `observability.ts`: remove the unused scaffolds `AgentColumnFinding`, `AgentColumn`,
  `ConflictTake`, `Conflict` and the old `MultiAgentRun`. No code outside the vendor dirs uses them
  (grep). `AgentStats` and `Curator*` stay. Add:
  - `MultiAgentRunAgent` `{ run_id, agent_id|null, agent_name|null, provider|null, model|null,
    status: 'running'|'done'|'failed'|'cancelled', error|null, duration_ms|null, tokens_in|null,
    tokens_out|null, cost_usd|null, score|null, verdict|null, summary|null, findings: FindingRecord[] }`
    (`agent_name: null` → "Unknown agent", EC-4)
  - `FindingGroupMember` `{ finding_id, agent_id|null, run_id, severity, title }`
  - `FindingGroup` `{ id, file, start_line, end_line, title, members: FindingGroupMember[],
    conflict: boolean }`. `id`, location and title come from the first member (see Grouping).
  - `MultiAgentRun` `{ id, pr_id, pr_number, pr_title, repo_full_name|null, head_sha|null, ran_at,
    agents: MultiAgentRunAgent[], groups: FindingGroup[] }`. `repo_full_name` and `head_sha` feed
    `FindingCard`'s GitHub link **[P]** (RV-6).
  - `RunEstimate` `{ agent_id, duration_ms|null, cost_usd|null }` · `RunEstimates` = `RunEstimate[]`

### Server — reviews module (the reused route and executor)
- `routes.ts`: `RunRequest.parse` as today; `resolveTargets(workspaceId, { agentIds?, agentId?, all? })`.
- `service.ts` `resolveTargets`: `agentIds` (de-duplicated) first. Every id goes through
  `agents.getById`, and any miss → `NotFoundError` 404 **before** any insert (AC-14). Then `all`,
  then `agentId` (unchanged). Empty, malformed or more than 50 ids → `ZodError` → the global
  handler's **422** `validation_error` (the spec's Verify hint says 400, RV-4).
- `service.ts` `runReview`: when `targets.length > 0`, it calls `store.createMultiAgentRun({ id:
  batchId, workspaceId, prId })` before the `agent_runs` inserts. It returns `{ runs, reviews: [],
  multi_agent_run_id: batchId | null }`. There is no new column and no migration (S-1, S-2).
- `ports.ts` `ReviewStore` + `createMultiAgentRun(values: { id; workspaceId; prId }): Promise<void>`.
  It is implemented in `repository/run.repo.ts` and delegated from `repository.ts`.
- `run-executor.ts` `executeRuns`: replace the `for … await runOneAgent` loop with
  `await Promise.all(jobs.map((job) => runAgentLogged(job)))`. Each wrapper keeps today's
  try/catch and logging, so one rejection never short-circuits the others (AC-16, AC-17). The
  diff and intent pre-work and `failAll` are unchanged (AC-15). `RunLogger.forRun` is stateless,
  and every per-run piece (bus buffer, trace, cancel flag) is keyed by run id. That is the only
  change to the executor (R8).

### Server — new module `server/src/modules/multi-agent/` (flat, onion rings by file name)
- `constants.ts`: `TITLE_OVERLAP_MIN = 0.5`.
- `helpers.ts` (pure):
  - `normalizeTitleWords(title)`: lower-case, strip punctuation (`/[^\p{L}\p{N}\s]/gu`), split on
    whitespace, return the set.
  - `titleOverlap(a, b)` = shared ÷ size of the smaller set (0 when either is empty).
  - `similar(f, g)`: same `file` (string equality), inclusive range overlap, and (same
    `category` or `titleOverlap ≥ 0.5`).
  - `groupFindings(items: { finding, agentId, runId }[], agents: { agentId, runId, status }[])
    → FindingGroup[]`. Sort by `(file, start_line, end_line, agentKey, finding id)`, where
    `agentKey = agent_id ?? run_id`. Walk in that order. A finding joins the **first** open group
    that has no member with its `agentKey` and has a member it is `similar` to; otherwise it starts
    a new group. **Fixed order, first fit** (RV-1, owner decision). `conflict` = members'
    severities differ, or some agent with status `done` has no member. Output order: by file,
    then start line.
- `ports.ts`: `MultiAgentStore { getParent(workspaceId, id); agentRunsOfBatch(workspaceId, id);
  reviewsWithFindingsForRuns(workspaceId, runIds); estimates(workspaceId) }`.
- `repository.ts` (Drizzle; every query filtered by `workspace_id`):
  - `getParent`: `multi_agent_runs` ⋈ `pull_requests` ⋈ `repos` by id → PR number, title, repo
    full name, head sha; a miss → `undefined`.
  - `agentRunsOfBatch`: `agent_runs` where `batch_id = id`, left-joined with `agents.name`, ordered
    by `agents.name`, then run id.
  - Reviews `kind = 'review'` where `run_id IN (…)` plus their findings (newest review per run).
  - `estimates`: `agents LEFT JOIN agent_runs ON agent_id = agents.id AND status = 'done' AND
    agent_runs.model = agents.model`, grouped by agent, `avg(duration_ms)`, `avg(cost_usd)` (SQL
    `avg` skips nulls, so no known cost → `null`, AC-8). Results are rounded to integer ms.
- `service.ts` `MultiAgentService`:
  - `getRun(workspaceId, id)`: no parent → `NotFoundError` 404 (AC-18, NFR-4). Otherwise it
    assembles `MultiAgentRun`, maps findings with the reviews module's `helpers.ts`
    `findingRowToDto` (lint:arch allows importing another module's helpers), and computes
    `groups` with `groupFindings`. Read-only (AC-27).
  - `estimates(workspaceId)`.
- `routes.ts`: `GET /multi-agent/runs/:id` → `MultiAgentRun`, `GET /multi-agent/estimates` →
  `RunEstimates`, both with zod `params` and `getContext`. `buildMultiAgentService(c)` builds the
  service from `c.db`, and the module is registered in `modules/index.ts`.
- `MultiAgentParentRecord` (if the service needs a record type) goes in `modules/_shared/records.ts`.
  No schema change, so `db/rows.ts` stays unchanged.

### Client
- Moves (S-7, `git mv`, kebab-case folders like `run-cost-badge`):
  `pulls/[number]/_components/RunTraceDrawer/**` → `client/src/components/run-trace-drawer/`,
  `…/FindingCard/**` → `client/src/components/finding-card/`, `…/EvalCaseDialog/**` →
  `client/src/components/eval-case-dialog/`. Importers are updated (`PrDetailView`,
  `FindingsPanel`, `DiffTab`, `FindingCard` → `@/components/eval-case-dialog`), and so are the
  tests' relative `messages/en/*.json` imports. Test bodies are unchanged.
  - `FindingCard` gains an optional `learn?: boolean` prop. When it is set, the expanded actions
    show a disabled **Learn** button with `title` = "Available with Memory" and no handler (AC-23).
- Hooks:
  - `client/src/lib/hooks/reviews.ts`: `useRunReview` accepts `agentIds`, and its response type
    carries `multi_agent_run_id`. `useFindingAction` also invalidates `multiAgentKeys.all` (AC-24).
  - New `client/src/lib/hooks/multi-agent.ts`:
    - `multiAgentKeys` (`all`, `run(id)`, `estimates`).
    - `useMultiAgentRun(id)`: `refetchInterval: (q) => anyRunning(q.state.data) ? 2000 : false`
      (AC-20). A failed refetch keeps the last data (TanStack default).
    - `useRunEstimates()`.
- New pure `client/src/lib/multi-agent.ts` (tested):
  - `estimateTotals(checked, estimates) → { durationMs: max|null, costUsd: sum|null, partial }` (AC-9, AC-8)
  - `anyRunning(run)`
  - `takesFor(group, agents) → { agentId, label: { severity, title } | 'did_not_flag' | status }[]` (AC-29)
  - `visibleGroups(groups, onlyConflicts)` (AC-30)
  - `othersInGroup(findingId, groups, agents) → names[]` (AC-28)
  - `headerTotals(agents) → { longestMs, totalCost }` (AC-21, G-9)
- **Picker** `RunReviewDropdown` (same folder and props, so `PrDetailHeader` is unchanged). The kit's
  `Dropdown` takes only `items`, so this becomes a small popover inside the component: an absolute
  panel like the kit's, closed by outside click or Escape. It holds the "Pick agents to run"
  heading, a kit `Checkbox` per agent (enabled ones checked first, the time estimate or "no
  estimate yet" as hint), the merged warning (EC-18), "Clear", "Run multi-agent review (N)"
  (disabled at N = 0) and "Configure agents…" → `/agents`. Run → `mutateAsync({ prId, agentIds })`,
  the existing `onRunStart`/`onRunsStarted`/`onRunSettled` callbacks, then
  `router.push('/multi-agent/' + multi_agent_run_id)` (AC-3, S-8).
- **Nav**: `client/src/vendor/ui/nav.ts` (the allowed exception) gains a `GLOBAL` section with
  `{ key: 'multi-agent', label: 'Multi-Agent Review', icon: 'Users', href: '/multi-agent' }`
  **[P]** for the icon. `activeKeyFor` already maps `/multi-agent` (AC-11).
- **Configure Run** `client/src/app/multi-agent/page.tsx` (Server Component) →
  `_components/ConfigureRunView/`:
  - A PR `SelectInput` from `usePulls(activeRepo.id)` (`useActiveRepo`), with titles as text.
  - Before a PR is chosen, the "Pick a pull request first" placeholder (AC-4).
  - With no agents, the existing `runs.page.noAgents` empty state with a link to `/agents` (AC-6).
  - `_components/AgentCard` per agent: checkbox, name, description, estimates or "no estimate
    yet" (AC-5, AC-8), plus "Select all".
  - The totals line (AC-9, partial marker) and the "Run multi-agent review (N)" button, disabled
    without a PR or an agent (G-1), which starts the run and navigates (AC-10).
- **Results** `client/src/app/multi-agent/[runId]/page.tsx` → `_components/MultiAgentResultsView/`:
  - `useMultiAgentRun(runId)`; 404 → not-found state (AC-19).
  - Header: PR #number + title, agent count, "parallel" (G-2), longest duration, total cost (AC-21).
  - A Columns/Tabs switch built from `kind="tertiary"` buttons (client INSIGHTS 2026-11-27); local
    state, default Columns (the URL is not used, S-10).
  - `_components/AgentColumns`: one column per agent with name, status text, score, duration,
    cost, findings (severity, title, `file:line`), a "+N agents" chip and "View trace". Failed
    or cancelled → status and error text (AC-22). The row scrolls horizontally (EC-7).
  - `_components/AgentTabs`: a tab per agent with its score. The panel shows summary, score,
    duration, cost, "View trace" and `FindingCard`s (`agentId` = the run's agent, `learn`, the
    chip above each card) wired to `useFindingAction` (AC-23, AC-24).
  - `_components/DisagreementSection`: rows from `visibleGroups`, a "Show only conflicts" kit
    `Toggle` with a label, takes from `takesFor` as text, and a one-line empty state (AC-29–31).
  - `_components/GroupChip`: "+N agent(s)" with the other names in its text and `title` (AC-28).
  - "View trace" sets local state that opens `RunTraceDrawer` (`runId`, `agentName`,
    `prNumber`, that agent's `findings`, `running = status === 'running'`) (AC-32–34).
- Strings: `messages/en/prReview.json` `runReview.*` (picker; the `runAll` key is removed) and
  `messages/en/runs.json` `multiAgent.*` (Configure Run and results). The old `runs.page.*` keys
  stay, and `page.noAgents` is reused (AC-6).

### Untrusted inputs → where mitigated
| Input | Mitigation | Step / test |
|---|---|---|
| `agentIds` in the request body | zod UUID array 1–50, de-duplicated; each id looked up in the caller's workspace, 404 before any insert | 1 (contract), 3 (`multi-agent-run.it` AC-14: `[]`, `"x"`, 51 ids → 422; foreign id → 404; row counts unchanged) |
| Multi-agent run id in the URL | zod `IdParams`; parameterised Drizzle lookup filtered by `workspace_id` | 4 (`multi-agent-read.it` AC-18: another workspace's id → 404) |
| Model output (titles, rationale, fixes, summaries) | already zod-parsed and grounded by reviewer-core; rendered as React text or through `FindingCard`'s existing `Markdown`, never `dangerouslySetInnerHTML` | 8 (`MultiAgentResultsView` test: a `<script>` title renders as text in the column, tab and disagreement row) |
| File paths in findings | compared as strings in `similar`, never opened; rendered as text | 2 (`multi-agent-grouping` table: `../x.ts` vs `x.ts` never group) |
| PR title (GitHub) | rendered as text in the select and header | 7, 8 (rendered via text nodes; covered by the `<script>` test) |
| Live log lines (SSE) | existing `LiveLogStream` text rendering, unchanged (moved drawer) | 5 (drawer tests pass after the move) |

## Steps
### 1 [x] Contracts in both shared copies and the byte-equality test
- Lane: main · After: —
- Files: `{server,client}/src/vendor/shared/contracts/{observability,platform,review-api}.ts` (change),
  `server/test/multi-agent-contracts.test.ts` (new)
- Skills: zod, unit-testing, typescript-expert
- Do: The contract changes in Design, made identically in both copies. The test (AC-12 contract
  part) reads each pair with `readFileSync` and expects them equal. It also parses a
  `MultiAgentRun` fixture, a `RunRequest` with `agentIds`, and rejects `agentIds: []` and 51 ids.
- Check: `cd server && pnpm exec vitest run multi-agent-contracts contracts && pnpm typecheck && pnpm lint:arch` · `cd client && pnpm typecheck`

### 2 [x] Pure grouping and conflict helper, table tests first
- Lane: server · After: 1
- Files: `server/src/modules/multi-agent/{constants,helpers}.ts` (new), `server/test/multi-agent-grouping.test.ts` (new)
- Skills: onion-architecture, unit-testing, typescript-expert
- Do: Write the tests first, then `normalizeTitleWords`, `titleOverlap`, `similar`, `groupFindings`
  as in Design. Tests named `AC-n: …`:
  - AC-25: a table of pairs (same file plus overlap plus category; plus ≥ 50 % words only;
    touching ranges; other file; disjoint; same agent never; punctuation and case ignored; `../x.ts`
    ≠ `x.ts`), a single-finding group, and the A1/A2/B1 first-fit case (RV-1).
  - AC-26: 20 shuffles give deep-equal groups.
  - AC-27 (pure part): members carry finding, agent and run ids.
  - AC-30 (`conflict`): same-severity 3/3 → false; a `done` agent without a member → true;
    differing severities → true (EC-12); a `failed` agent missing → false. EC-6: one agent → no
    conflicts.
- Check: `cd server && pnpm exec vitest run multi-agent-grouping && pnpm lint:arch && pnpm typecheck`

### 3 [x] Run request: `agentIds`, parent row, concurrent executor
- Lane: server · After: 2
- Files: `server/src/modules/reviews/{routes,service,ports,repository,run-executor}.ts` (change),
  `server/src/modules/reviews/repository/run.repo.ts` (change), `server/test/multi-agent-run.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, security, unit-testing
- Do: The reviews changes in Design. In the integration tests, set up the agents as in server
  INSIGHTS 2026-11-27 (disable the seeded agents, create N), use `MockGitClient` with a diff, and
  poll for the trace row (server INSIGHTS 2026-11-24). Tests:
  - AC-12: 3 ids → one parent with `pr_id`; 3 runs with `batch_id` = its id; the response holds it
    and arrives while a gated LLM is still pending. `{agentId}` and `{all:true}` also create a
    parent. `{all:true}` with no enabled agent → `multi_agent_run_id: null`, no parent (RV-2).
  - AC-14: `[]`, a non-UUID, 51 ids → 422; a random UUID and another workspace's agent → 404;
    `agent_runs` and `multi_agent_runs` counts unchanged.
  - AC-15: 3 agents → one `git.diff` call, one intent `completeStructured`.
  - AC-16: a `GatedLLM` (subclass of `MockLLMProvider`) counts in-flight calls and waits on one
    shared promise. All 3 calls are in flight before release, which is deterministic and not
    timed (RV-5). A second case with a 300 ms delay finishes 3 agents in under 600 ms.
  - AC-17: the LLM throws for agent B → A and C `done` with findings, B `failed` with its error.
  - AC-35: a review with one off-diff finding → the trace `stats` has tokens and cost, and `log`
    holds `grounding dropped "<title>": <reason>`.
- Check: `cd server && pnpm exec vitest run multi-agent-run.it reviews.it reviews-intent.it mcp-fixtures && pnpm lint:arch && pnpm typecheck`

### 4 [x] Results read and estimates read (new module)
- Lane: server · After: 3
- Files: `server/src/modules/multi-agent/{ports,repository,service,routes}.ts` (new), `server/src/modules/index.ts` (change),
  `server/src/modules/_shared/records.ts` (change, only if a record is needed), `server/test/multi-agent-read.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, postgresql-table-design, security
- Do: The module as in Design. Seed `multi_agent_runs`, `agent_runs` (`batch_id`), `reviews` and
  `findings` directly (server INSIGHTS 2026-11-20). Tests:
  - AC-18: every field; only this batch's runs, not an older review of the same PR (EC-10);
    unknown id and another workspace's id → 404 (NFR-4).
  - AC-27: members carry the ids; a `findings` snapshot is deep-equal before and after two reads.
  - EC-4: `agent_id` null → `agent_name: null`, findings still listed.
  - EC-5: deleting the PR deletes the parent → 404.
  - AC-7: `done` runs of the current model (means), runs of another model and `failed` runs
    ignored, an agent without runs → nulls, a run with `cost_usd` null skipped by the cost mean.
- Check: `cd server && pnpm exec vitest run multi-agent-read.it multi-agent-grouping multi-agent-contracts && pnpm lint:arch && pnpm typecheck`

### 5 [x] Move `RunTraceDrawer`, `FindingCard`, `EvalCaseDialog` to `src/components`; Learn button
- Lane: client · After: 1
- Files: `client/src/components/{run-trace-drawer,finding-card,eval-case-dialog}/**` (new, by `git mv` from
  `client/src/app/repos/[repoId]/pulls/[number]/_components/{RunTraceDrawer,FindingCard,EvalCaseDialog}/**`),
  `client/src/app/repos/[repoId]/pulls/[number]/_components/{PrDetailView/PrDetailView.tsx,FindingsPanel/FindingsPanel.tsx,DiffTab/DiffTab.tsx}` (change),
  `client/messages/en/prReview.json` (change: `finding.learn`, `finding.learnTooltip`)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing
- Do: Move the files, then fix imports (`@/components/…`; tests' message imports with the new
  depth). Add `learn`. New tests in the moved files:
  - AC-23 (card part): `learn` → the button is disabled with the tooltip, a click sends no
    request; without `learn` → no button.
  - AC-33: trace fixture → each section title, log lines, copy button; a failed run without raw
    output → copy disabled (EC-16).
  - AC-34: `running` → Live log tab active.
- Check: `cd client && pnpm exec vitest run run-trace-drawer finding-card eval-case-dialog FindingsPanel DiffTab ProjectContextBlocks architecture && pnpm typecheck`

### 6 [x] Hooks, pure helpers, the PR-page picker and the nav entry
- Lane: client · After: 5
- Files: `client/src/lib/hooks/{reviews,multi-agent}.ts` (change / new), `client/src/lib/multi-agent.ts` + `multi-agent.test.ts` (new),
  `client/src/app/repos/[repoId]/pulls/[number]/_components/RunReviewDropdown/{RunReviewDropdown.tsx,constants.ts,styles.ts,RunReviewDropdown.test.tsx}` (change),
  `client/src/vendor/ui/nav.ts` (change), `client/src/test/multi-agent-nav.test.tsx` (new), `client/messages/en/prReview.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing
- Do: Hooks, `lib/multi-agent.ts` (all helpers in Design), picker and nav. Tests:
  - lib: AC-9 (8.2 s/$0.06 + 7.4 s/$0.05 → 8.2 s, $0.11), AC-8 (partial), AC-29 (`takesFor`: A
    flagged, B `done` → did not flag, C `failed` → failed; EC-14 only run agents), AC-30
    (`visibleGroups`), AC-28 (`othersInGroup`), AC-20 (`anyRunning`), AC-21 (`headerTotals`).
  - Picker: AC-1 (checkboxes, enabled pre-checked, estimate hints, no "Run all"), AC-2 (Clear →
    disabled; two checked → "(2)"), AC-3 (body `{ agentIds }`, `push('/multi-agent/<id>')`),
    EC-18 (merged warning).
  - AC-11: `NAV` has a GLOBAL section with `/multi-agent`; `activeKeyFor('/multi-agent/x')` →
    `multi-agent`.
- Check: `cd client && pnpm exec vitest run multi-agent RunReviewDropdown multi-agent-nav architecture && pnpm typecheck`

### 7 [x] Configure Run page
- Lane: client · After: 6
- Files: `client/src/app/multi-agent/page.tsx` (new),
  `client/src/app/multi-agent/_components/{ConfigureRunView,AgentCard}/**` (new: component, `index.ts`, `styles.ts`, test),
  `client/messages/en/runs.json` (change: `multiAgent.configure.*`)
- Skills: frontend-ui-architecture, next-best-practices, react-best-practices, react-testing-library
- Do: As in Design. Tests:
  - AC-4: no PR → placeholder, button disabled.
  - AC-5: 3 agents (1 disabled) → 3 cards, 2 checked, descriptions, "Select all".
  - AC-6: no agents → "Enable agents to run reviews" with a link to `/agents`.
  - AC-8: "no estimate yet" and the partial marker.
  - AC-9: the totals text.
  - AC-10: POST body and navigation.
  - NFR-3: checkboxes have labels.
- Check: `cd client && pnpm exec vitest run ConfigureRunView AgentCard architecture && pnpm typecheck`

### 8 [x] Results page: Columns, Tabs, disagreements, chips, trace drawer
- Lane: client · After: 7
- Files: `client/src/app/multi-agent/[runId]/page.tsx` (new),
  `client/src/app/multi-agent/[runId]/_components/{MultiAgentResultsView,AgentColumns,AgentTabs,DisagreementSection,GroupChip}/**` (new),
  `client/messages/en/runs.json` (change: `multiAgent.results.*`)
- Skills: frontend-ui-architecture, next-best-practices, react-best-practices, react-testing-library, unit-testing
- Do: As in Design. Tests (fetch mocked, fake timers for polling):
  - AC-19: a 404 → not-found.
  - AC-20: a `running` fixture refetches at 2 s; an all-`done` one does not.
  - AC-21: columns and the header (with "parallel").
  - AC-22: failed or cancelled text with the error, "View trace" kept (EC-1, EC-15).
  - AC-23: expand → confidence, fix, the four buttons, Learn disabled.
  - AC-24: Accept → `POST /findings/:id/accept` and the accepted state; eval → dialog with the
    agent id.
  - AC-28: chip "+1 agent" with the other name on both findings.
  - AC-29–31: rows, takes, toggle, empty state.
  - AC-32: "View trace" in each mode → drawer with that run id and the agent and PR title.
  - NFR-3: tabs, switch and toggle are labelled buttons; status is text.
  - Untrusted: a `<script>` title renders as text.
- Check: `cd client && pnpm exec vitest run MultiAgentResultsView AgentColumns AgentTabs DisagreementSection GroupChip architecture && pnpm typecheck && pnpm build`

## Verification
Server tests and client component tests are named `AC-n: …`, so `-t "AC-n:"` selects one criterion.

| AC | Command |
|---|---|
| AC-1 | `cd client && pnpm exec vitest run RunReviewDropdown -t "AC-1:"` |
| AC-2 | `cd client && pnpm exec vitest run RunReviewDropdown -t "AC-2:"` |
| AC-3 | `cd client && pnpm exec vitest run RunReviewDropdown -t "AC-3:"` |
| AC-4 | `cd client && pnpm exec vitest run ConfigureRunView -t "AC-4:"` |
| AC-5 | `cd client && pnpm exec vitest run ConfigureRunView AgentCard -t "AC-5:"` |
| AC-6 | `cd client && pnpm exec vitest run ConfigureRunView -t "AC-6:"` |
| AC-7 | `cd server && pnpm exec vitest run multi-agent-read.it -t "AC-7:"` |
| AC-8 | `cd client && pnpm exec vitest run ConfigureRunView multi-agent -t "AC-8:"` |
| AC-9 | `cd client && pnpm exec vitest run ConfigureRunView multi-agent -t "AC-9:"` |
| AC-10 | `cd client && pnpm exec vitest run ConfigureRunView -t "AC-10:"` |
| AC-11 | `cd client && pnpm exec vitest run multi-agent-nav -t "AC-11:"` |
| AC-12 | `cd server && pnpm exec vitest run multi-agent-run.it multi-agent-contracts -t "AC-12:"` |
| AC-13 | `cd server && pnpm exec vitest run reviews.it mcp-fixtures` |
| AC-14 | `cd server && pnpm exec vitest run multi-agent-run.it -t "AC-14:"` |
| AC-15 | `cd server && pnpm exec vitest run multi-agent-run.it -t "AC-15:"` |
| AC-16 | `cd server && pnpm exec vitest run multi-agent-run.it -t "AC-16:"` |
| AC-17 | `cd server && pnpm exec vitest run multi-agent-run.it -t "AC-17:"` |
| AC-18 | `cd server && pnpm exec vitest run multi-agent-read.it -t "AC-18:"` |
| AC-19 | `cd client && pnpm exec vitest run MultiAgentResultsView -t "AC-19:"` |
| AC-20 | `cd client && pnpm exec vitest run MultiAgentResultsView multi-agent -t "AC-20:"` |
| AC-21 | `cd client && pnpm exec vitest run MultiAgentResultsView AgentColumns -t "AC-21:"` |
| AC-22 | `cd client && pnpm exec vitest run AgentColumns AgentTabs -t "AC-22:"` |
| AC-23 | `cd client && pnpm exec vitest run AgentTabs finding-card -t "AC-23:"` |
| AC-24 | `cd client && pnpm exec vitest run AgentTabs -t "AC-24:"` |
| AC-25 | `cd server && pnpm exec vitest run multi-agent-grouping -t "AC-25:"` |
| AC-26 | `cd server && pnpm exec vitest run multi-agent-grouping -t "AC-26:"` |
| AC-27 | `cd server && pnpm exec vitest run multi-agent-grouping multi-agent-read.it -t "AC-27:"` |
| AC-28 | `cd client && pnpm exec vitest run GroupChip AgentColumns AgentTabs multi-agent -t "AC-28:"` |
| AC-29 | `cd client && pnpm exec vitest run DisagreementSection multi-agent -t "AC-29:"` |
| AC-30 | `cd client && pnpm exec vitest run DisagreementSection multi-agent -t "AC-30:"` · `cd server && pnpm exec vitest run multi-agent-grouping -t "AC-30:"` |
| AC-31 | `cd client && pnpm exec vitest run DisagreementSection -t "AC-31:"` |
| AC-32 | `cd client && pnpm exec vitest run MultiAgentResultsView -t "AC-32:"` |
| AC-33 | `cd client && pnpm exec vitest run run-trace-drawer -t "AC-33:"` |
| AC-34 | `cd client && pnpm exec vitest run run-trace-drawer -t "AC-34:"` |
| AC-35 | `cd server && pnpm exec vitest run multi-agent-run.it -t "AC-35:"` |
| AC-36 | `test -z "$(git diff --name-only main... -- ci agent-runner client/messages/en/compose.json)"` (no Compose Review drawer component exists yet; its strings are the only trace) · `cd client && pnpm test` |
| AC-37 | *(manual)* On one PR, run a multi-agent review with 1 agent and then with the same agent plus 2 more. Record in the PR description the wall time (request → last agent finished, from `agent_runs.ran_at` and the latest finish), tokens in/out and total cost of each, and their measured ratio. |
| AC-38 | *(manual)* The PR description says this feature merges before Export to CI and lists the spec's Shared files, plus the three moved components. |
| AC-39 | `cd server && pnpm typecheck && pnpm lint:arch && pnpm exec vitest run` · `cd client && pnpm typecheck && pnpm test` · *(manual)* the owner runs the SPEC-03 eval of each benchmark agent before and after; recall, precision and grounding pass rate do not drop. |

## Later
- The S-10 cuts: view mode in the URL, Configure Run prefill, per-agent colours and icons, a
  "deleted agent" label beyond "Unknown agent", a grouping performance budget, an MCP tool,
  cancel-all.
- Remove the unused `runs.page.*` strings once the old multi-agent wording is confirmed dead.
- A concurrency cap in `executeRuns` if workspaces grow beyond a handful of agents (S-3).

## Open findings
None.
