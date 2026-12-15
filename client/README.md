# `@devdigest/web` — the studio (Next.js 15)

The DevDigest UI: import repos, browse pull requests, run and read AI reviews,
and author agents. App Router + React Server/Client components, data via
**TanStack Query** hooks over the Fastify API. (This is the starter surface;
later milestones add the Skills, Memory, Eval, Blast/Brief, multi-agent, CI, and
dashboard screens.)

- **Stack:** Next.js 15 (App Router), React 19, TanStack Query, `next-intl`
  (messages in `messages/<locale>/*.json`), `recharts`, `mermaid`,
  `react-markdown`. UI primitives are vendored under `src/vendor/ui`
  (`@devdigest/ui`) and shared Zod contracts under `src/vendor/shared`
  (`@devdigest/shared`).
- **API base:** `NEXT_PUBLIC_API_BASE` (default `http://localhost:3001`), used by
  `src/lib/api.ts`. Every data hook lives in `src/lib/hooks/*`.
- **Run:** `pnpm dev` (`:3000`). **Test:** `pnpm test` (vitest + jsdom, fetch
  mocked — no API needed). **Typecheck:** `pnpm typecheck`.

## UI route map

Routes (`src/app/**/page.tsx`) and the API surface each leans on (via
`src/lib/hooks/*` → `src/lib/api.ts`):

```mermaid
flowchart TD
  ROOT["/"] -->|"useRepos → GET /repos"| PULLS["/repos/:repoId/pulls<br/>PR list"]
  ONB["/onboarding<br/>add repo"] -->|"POST /repos"| API[("Fastify API")]
  PULLS --> PR["/pulls/:number<br/>review detail<br/>(overview · diff · findings)"]
  CONV["/repos/:repoId/conventions<br/>extract · curate · create skill"]
  CTX["/repos/:repoId/context<br/>Project Context (read-only)"]

  AGENTS["/agents"] --> AGENT["/agents/:id<br/>editor (config · skills · context · evals · ci)"]
  EVAL["/eval<br/>Eval Dashboard"]
  CIRUNS["/ci-runs<br/>CI Runs"]
  SKILLS["/skills<br/>grid · side preview · import"] --> SKILL["/skills/:id · /skills/new<br/>editor (config · preview · versions · context)"]
  SETTINGS["/settings/:section<br/>API keys · models"]
  MA["/multi-agent<br/>Configure Run"] --> MARUN["/multi-agent/:runId<br/>results (columns · tabs · disagreements)"]
  PR -->|"Run multi-agent review"| MARUN

  PULLS -->|"GET /repos/:id/pulls · /repos/:id/index-state"| API
  PR -->|"GET /pulls/:id · /reviews · /pulls/:id/blast · /pulls/:id/brief · /pulls/:id/comments<br/>POST /pulls/:id/review · /pulls/:id/brief · /findings/:id/(accept|dismiss)"| API
  AGENTS -->|"/agents · /agents/:id · /agents/:id/skills"| API
  SKILLS -->|"/skills · /skills/:id · /skills/:id/versions<br/>POST /skills/import/preview"| API
  CONV -->|"/repos/:id/conventions · POST …/extract · PUT …/conventions/:cid<br/>POST …/skill-draft · POST /skills"| API
  CTX -->|"GET /repos/:id/context · /repos/:id/context/doc"| API
  AGENT & SKILL -->|"GET|PUT /agents/:id/context · /skills/:id/context"| API
  SETTINGS -->|"/settings · /providers"| API
  AGENT -->|"/agents/:id/eval-cases · /eval-cases/:id · /eval-expectations/:id(/confirm)<br/>/agents/:id/eval-runs · /eval-runs/:id"| API
  PR -->|"GET|POST /findings/:id/eval-case"| API
  EVAL -->|"GET /eval-runs?limit=20"| API
  MA -->|"GET /repos/:id/pulls · /agents · /multi-agent/estimates<br/>POST /pulls/:id/review {agentIds}"| API
  MARUN -->|"GET /multi-agent/runs/:id (polled) · /runs/:id/(trace|events)<br/>POST /findings/:id/(accept|dismiss) · /findings/:id/eval-case"| API
  AGENT -->|"POST /agents/:id/export-ci · GET /agents/:id/ci · PUT /agents/:id"| API
  CIRUNS -->|"GET /ci/runs"| API
```

Cross-cutting chrome lives in `src/components/app-shell` (nav, breadcrumbs,
`g`-then-key shortcuts). Pages are thin Server Components that render one client
`_components/<Name>View`; feature logic sits in colocated `_components/<Name>/`
folders, each with its own `*.test.tsx`. Root `error.tsx`, `global-error.tsx` and
`not-found.tsx` catch unexpected failures and unknown URLs. The layering rules
(no `'use client'` on routes, no inline query keys, no `app/` imports from shared
code, …) are enforced by `src/test/architecture.test.ts`.

**Skills (M2).** Skill rules shared by `/skills` and the agent Skills tab (slug check,
link ordering, "reaches the prompt" = link AND skill enabled) live in `src/lib/skills.ts`;
hooks in `src/lib/hooks/skills.ts` (incl. `useAgentSkills` / `useSetAgentSkills`, optimistic);
the type chip is `src/components/skill-type-badge`. Skill bodies render through the
`Markdown` primitive inside a `.skill-md` wrapper (`app/globals.css`), which restores
heading/list styles Tailwind's preflight strips. Runtime imports from `@devdigest/shared`
work because `next.config.mjs` maps `.js` → `.ts` (`extensionAlias`).

**Conventions (M2).** `/repos/:repoId/conventions` (sidebar SKILLS LAB → Conventions, `g c`)
runs the extractor, lists candidates as `ConventionCard`s (accept / reject toggles, inline
rule edit, evidence linked to GitHub at the cited lines) and opens
`CreateConventionSkillModal`, which edits the server-built draft and saves it through
`useCreateSkill` (`type: convention`, `source: extracted`, disabled by default). Hooks:
`src/lib/hooks/conventions.ts` (optimistic status / rule). Pure rules:
`src/lib/conventions.ts`.

**Blast radius (M4).** `BlastRadius` on the PR Overview tab (inside the PR Brief, or below it when no brief is shown) shows what depends
on the changed symbols: counts, one collapsible group per symbol, callers linked to GitHub at the
indexed commit, endpoints and crons apart. A degraded map adds a status with its reason and a Resync
button (`useBlastResync`: POST, poll index-state until `updatedAt` moves or 60 s pass, refetch).
Hooks: `src/lib/hooks/blast.ts`; labels: `messages/en/blast.json`.

**PR Brief (M5).** `PrBriefSection` opens the PR Overview tab, above the description. With no
brief it offers Generate; while one is generated it shows a skeleton and keeps both buttons
disabled. A brief shows the latest review verdict, the summary, a notice of every source that was
missing, partial or shortened, the IntentCard, the Blast Radius map, Risk areas (severity icon and
label, first file ref, expandable explanation) and Review focus (`path:line — reason` buttons), plus
model, tokens and cost. A brief for an older head SHA gets a "Stale" badge; Refresh brief makes a
new one. Clicking a file ref or focus item calls `onOpenFile`, and `PrDetailView` replaces the URL
once with `tab=diff&file=…&line=…` (`PrDetailView/helpers.ts`). `DiffTab` reads them back
(`focusFile`, `focusLine`): the group and card holding the file open, the card is outlined and
scrolled to, and the new-side line, if it is in a hunk, is highlighted (`data-focus-line`). A path
outside the PR's files shows "File not in this PR's diff" and focuses nothing. Hooks:
`src/lib/hooks/brief.ts`; labels: `messages/en/brief.json`.

**Project Context (M5).** `/repos/:repoId/context` (sidebar SKILLS LAB → Project Context) is a
read-only browser: the repository's documents, a rendered preview with token count, and the agents
and skills that use each one. Documents are attached in the agent editor's Context tab and the
skill editor's Context tab ("Project context to use"), both built on the shared
`src/components/context-docs-picker` (`ContextDocsPicker`: tick, filter, move up/down or drag,
"N of M attached", "≈ N tokens", Markdown preview with raw HTML inert; each change saves the whole
ordered list for the active repository). Pure row rules (attached first in saved order, missing
paths kept ticked, filter, token sum): `src/lib/project-context.ts`; hooks: `src/lib/hooks/context.ts`
(optimistic save). The Run trace drawer's Prompt assembly shows "Project Context Attached Specs"
(`ProjectContextBlocks`), one expandable block per document from `trace.project_context`;
older traces show the joined `specs` block as before. Labels: `messages/en/context.json`.

**Eval pipeline (M6).** An accepted or dismissed finding of an agent's review shows **Turn
into eval case** in its expanded actions (`canTurnIntoCase`); `ReviewRunAccordion` threads
`agent_id` → `FindingsPanel` → `FindingCard`. It opens `EvalCaseDialog` (portalled modal, focus
moved in and back on Escape): prefilled kind, file, lines, title, severity and the target case
name, nothing saved before Save; a 409 shows the case that already holds the finding, a 422 the
reason next to the line fields, then a link to the agent's Evals tab. The agent editor's **Evals**
tab (`?tab=evals`, `AgentEditor/_components/EvalsTab/`) has `CasesList` (counts, **Draft** label,
dataset version), `CaseView` (diff as text, Confirm / edit / delete expectations, rename / delete
case), `RunHistory` (**Run eval (N)**, disabled with the reason when no case is runnable; status
as text, metrics, versions, cost; pick two runs → **Compare**) and `RunCompare` (side by side,
deltas older → newer, a notice when the dataset versions differ). `/eval` (sidebar SKILLS LAB →
Eval Dashboard) lists the workspace's 20 newest runs, each linked to its agent's Evals tab. Run
lists poll every 5 s while a run is queued or running (`EVAL_POLL_MS`). Pure rules:
`src/lib/evals.ts`; hooks: `src/lib/hooks/evals.ts`; labels: `messages/en/eval.json`.

**Multi-Agent Review (M7).** The PR page's **Run Review** menu (`RunReviewDropdown`) is an agent
picker: "Pick agents to run", one kit `Checkbox` per agent (enabled ones pre-checked, each with
its time estimate or "no estimate yet"), **Clear**, **Run multi-agent review (N)** (disabled at 0)
and **Configure agents…**. `/multi-agent` (sidebar GLOBAL → Multi-Agent Review) is Configure Run:
a PR of the active repo, agent cards with description and time / cost estimates, **Select all**,
and the estimated total (longest time, summed cost, marked partial when an estimate is missing).
Both post `{ agentIds }` and open `/multi-agent/:runId`. The results page reads
`GET /multi-agent/runs/:id` and polls it every 2 s while any agent is `running`
(`MULTI_AGENT_POLL_MS`). It has a **Columns** / **Tabs** switch (local state): `AgentColumns` (status
as text, score, time, cost, findings with a "+N agents" `GroupChip`, the error of a failed or
cancelled run) and `AgentTabs` (summary and the shared `FindingCard`s with Accept / Dismiss / Turn
into eval case and a disabled **Learn** — "Available with Memory"). `DisagreementSection` lists
every finding group with each run agent's take (severity and title, "did not flag", or its
status) and a "Show only conflicts" toggle, on by default. "View trace" opens the same
`RunTraceDrawer` as the PR page. `RunTraceDrawer`, `FindingCard` and `EvalCaseDialog` live in
`src/components/{run-trace-drawer,finding-card,eval-case-dialog}` so both routes use them. Pure
rules: `src/lib/multi-agent.ts`; hooks: `src/lib/hooks/multi-agent.ts`; labels:
`messages/en/runs.json` (`multiAgent.*`) and `prReview.json` (`runReview.*`).

**Export to CI (SPEC-04).** The agent editor's **CI** tab (`?tab=ci`,
`AgentEditor/_components/CiTab/`) shows "Active in N repos", one row per installation (repository,
target, latest run status as text plus its age, a superseded note, **Update CI config**), **Add to
CI** / **Add repository**, **Fail CI on** (saved with `PUT /agents/:id`; it reaches CI only after
Update CI config) and the agent's run history. Both entry points open `ExportWizard`
(`AgentEditor/_components/ExportWizard/`, portalled kit `Modal` labelled by its title, focus kept
inside, Escape closes) with `ExportWizardSteps`: **Target** (GitHub Actions; CircleCI, Jenkins and
Generic CLI disabled with "Coming soon"; repository select, preselecting the active one),
**Preview** (file list and text; only `.github/workflows/devdigest-review.yml` is editable; server
warnings, a workflow rejected on install with its rule, a "files were generated again" notice
after a 409 `preview_stale`), **Configure** (trigger chips, `reopened` off by default; GitHub
review / PR comment / none; a change re-previews and asks before replacing a hand edit; the
expected secrets and the `devdigest-review` job to mark required) and **Install** (**Open a PR**
with `LiveLogStream` phases and the PR link, or **Download ZIP** via `downloadBase64Zip`; errors
keep the ZIP option). `/ci-runs` (sidebar GLOBAL → CI Runs) lists the workspace's runs in the
shared `src/components/ci-runs-table` (`CiRunsTable`: repo, PR #, agent or "deleted agent", status
as text, findings, cost with `—`, duration, GitHub link only through `safeGithubUrl`), with a
Refresh button, a `degraded` banner and an empty state pointing to Add to CI. CI data is fetched
with `staleTime` 60 s and no refetch on focus, since each read calls GitHub. Pure rules:
`src/lib/ci.ts`; hooks: `src/lib/hooks/ci.ts`; labels: `messages/en/ci.json`.

**Form controls.** `app/globals.css` sets `color-scheme` per theme (so an open `<select>`
list is drawn dark in the dark theme) and adds an accent border on focus for the kit's
`TextInput` / `SelectInput` / `Textarea`, whose inline styles set `outline: none`. The
vendored kit is untouched; extend these rules there rather than per screen.

## Testing

Component/interaction tests (`*.test.tsx`) run under vitest + jsdom with `fetch`
mocked, so they need neither the API nor a browser. The real browser journeys
(client + API + seeded DB) are covered by the deterministic agent-browser suite
in [`../e2e`](../e2e/README.md) and the `e2e-web.yml` workflow. See
[`../TESTING.md`](../TESTING.md).
