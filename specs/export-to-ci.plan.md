# Plan: Export to CI — run a reviewer agent in a repository's GitHub Actions
<!-- Written by implementation-planner once the Specification is approved. Status stays in the spec's
     header and the index. -->
- **Spec:** [export-to-ci.md](export-to-ci.md) · SPEC-04
- **Workflow:** multi-agent — lanes: `main` (step 1), `server` (steps 2–4), `client` (steps 5–8)

Owner decisions (2026-12-15, planning):
- Multi-agent workflow.
- RV-1…RV-10 (Open findings) are non-blocking. The plan goes ahead and the wording goes to `/spec-creator` later.
- CI `agent_runs` keep `pr_id` (AC-27 as written), so they show in that PR's run history and cost.
- The ZIP is built on the server and returned as base64 in JSON.

Verified 2026-12-15: `upstream/lesson-7-lab/agent-runner`'s `agent-runner/`, unchanged, passes
`pnpm typecheck`, `pnpm test` (23) and `pnpm build` against this branch's `reviewer-core` and
`server/src/vendor/shared`. The build emits **3 files**: `dist/index.js` (1.6 MB), the chunk
`dist/240.index.js` (a lazily imported `DOMException` polyfill) and `dist/package.json`
(`{"type":"module"}`). All three ship (RV-2). The runner's typecheck and build need
`server/node_modules` and `reviewer-core/node_modules` installed.

## Design

### Prerequisite — `agent-runner/` (R21)
`git checkout upstream/lesson-7-lab/agent-runner -- agent-runner`, with no edits (R9). It uses pnpm
and its `dist/` is git-ignored. Its contract with the workflow is fixed by its source:
- It reads `OPENROUTER_API_KEY`, `GITHUB_TOKEN`, `GITHUB_REPOSITORY` (set by Actions), `PR_NUMBER`
  and `DEVDIGEST_POST_AS`.
- It needs exactly one `.devdigest/agents/*.yaml`.
- It writes `devdigest-result.json` only when a review completes.
- It exits 1 on a gate trigger or a hard failure.

The workflow passes `post_as` as `DEVDIGEST_POST_AS`, which closes the runner's own open question
(its `insights/INSIGHTS.md`).

### Contracts — new `contracts/ci.ts`, byte-identical in both `@devdigest/shared` copies
The `Export-to-CI + CI Runs` section moves out of **both** `eval-ci.ts` copies (the client copy lacks
`AgentManifest` today) into `contracts/ci.ts`, and both barrels export it. Nothing imports these names
today. `AgentManifest` and `CiResultArtifact` move **unchanged**, because the runner parses with them
through the barrel (R9).
- `CiTarget` (unchanged) · `CiTrigger` = `opened | synchronize | reopened` (G-2 **[P]**) ·
  `CiPostAs` = `github_review | pr_comment | none`
- `CiFile` `{ path, contents: string|null, editable, size_bytes }`. `contents: null` only for
  `.devdigest/runner/*` (the Preview shows "built runner, N KB").
- `CiExportInput` `{ repo_id: uuid, target: CiTarget default 'gha', action: 'preview'|'open_pr'|'zip',
  triggers: CiTrigger[] min 1 default ['opened','synchronize'], post_as default 'github_review',
  workflow?: string ≤ 20000, bundle_hash?: string }`. It replaces the old `repo` / `base` /
  `action: 'files'` shape: the default branch comes from `repos` (EC-4).
- `CiInstallation` (unchanged) · `CiExport` `{ installation: CiInstallation|null, files: CiFile[],
  bundle_hash, job_name, pr_url: string|null, zip_base64: string|null, warnings: string[] }`
- `CiRunStatus` (unchanged) · `CiRun` `{ id, github_run_id, ci_installation_id|null, agent_id|null,
  agent_name|null (null → "deleted agent", EC-11), repo, pr_number|null, pr_id|null, status, reason|null,
  findings_count|null, blockers|null, cost_usd|null, duration_ms|null, github_url|null,
  artifact_agent|null, agent_mismatch: boolean, ran_at }`
- `CiRunList` `{ runs: CiRun[], degraded: string|null }`
- `CiInstallationSummary` = `CiInstallation` + `{ latest_run: { status, ran_at }|null, superseded: boolean }`
- `AgentCi` `{ active_repos, installations: CiInstallationSummary[], runs: CiRun[], degraded: string|null }`

### DB — `server/src/db/schema/ci.ts`, one migration `0017_ci_export.sql`
Both tables are empty. This migration only adds columns and indexes, so a single `db:generate`
raises no rename prompt. Rename the file and its journal `tag` (server INSIGHTS 2026-11-27).
- `ci_installations` gains:
  - `updated_at` (set on every re-export)
  - unique `(agent_id, repo, target_type)`, so a re-export upserts and doesn't duplicate
- `ci_runs` gains:
  - `workspace_id uuid NOT NULL → workspaces CASCADE` (a run outlives its installation, EC-11)
  - `github_run_id bigint NOT NULL` with unique `(workspace_id, github_run_id)` (AC-28, EC-14)
  - `agent_id → agents SET NULL`, `agent_run_id → agent_runs SET NULL`
  - `repo text NOT NULL`, `duration_ms`, `blockers`, `reason`, `artifact_agent`
  - index `(workspace_id, ran_at DESC)`

  `source` is written as `'gha'`.
- `agent_runs` is unchanged. Each CI run writes `source='ci'`, `status` `done` (a result artifact
  exists) or `failed` (the existing vocabulary, so the PR run history renders it). It also writes
  `error = reason`, `findings_count`, `blockers`, `cost_usd`, `duration_ms`, `pr_id` (when imported),
  and `ran_at` = the run's start.
- `CiInstallationRecord` and `CiRunRecord` go in `modules/_shared/records.ts`, asserted in `db/rows.ts`.

### Server module `server/src/modules/ci/` (flat; onion rings by file name)
- `constants.ts`:
  - `WORKFLOW_PATH = '.github/workflows/devdigest-review.yml'`, `WORKFLOW_FILE = 'devdigest-review.yml'`
  - `JOB_NAME = 'devdigest-review'` (AC-12 **[P]**), `ARTIFACT_NAME = 'devdigest-result'`
  - `CI_BRANCH = 'devdigest/ci'`, `PR_TITLE = 'Add DevDigest CI review'`
  - the pinned `ACTIONS`, each with its tag kept for the trailing comment:
    - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`
    - `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0`
    - `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`
  - `MAX_RUNS_PER_REFRESH = 50`, `MAX_ARTIFACT_ZIP_BYTES = 1_048_576`, `MAX_RESULT_JSON_BYTES = 65_536` (NFR-3)
  - `RUNNER_BUILD_HINT = 'cd agent-runner && pnpm install && pnpm build'`
  - `SECRET_PATTERNS`: `sk-or-v1-[A-Za-z0-9]{20,}`, `gh[pousr]_[A-Za-z0-9]{30,}`, `github_pat_[A-Za-z0-9_]{20,}`
- `helpers.ts` (pure):
  - `slugify(name)` → `[a-z0-9-]`, falling back to `agent` / `skill`. `uniqueSlugs(names)` appends
    `-2`, `-3`, … (EC-2).
  - `buildManifest(agent, skillSlugs)` → YAML via the `yaml` package (new server dependency, the
    runner uses the same one). Fields: name, provider, model, system_prompt, skills, strategy,
    ci_fail_on.
  - `buildMemoryJsonl(rows)` → one `{ id, scope, kind, content, created_at }` per line, `''` when
    there are none (AC-7). No embedding or sources.
  - `bundleHash(files)` = sha256 of stable JSON of every file except the workflow (`node:crypto`).
  - `providerWarnings(agent)`: provider ≠ `openrouter` → "CI calls OpenRouter with model …" (RV-9 **[P]**).
  - `deriveCiStatus(conclusion, artifact)`: AC-29 table. A non-success conclusion (`failure`,
    `cancelled`, `timed_out`, …) counts as failure, and `null` means in progress → `running`.
  - `readResult(entry)`: `missing` | `too_large` | `invalid` | `ok` + `CiResultArtifact.safeParse`
    (AC-30). `agentMismatch(artifact, manifestName)` (AC-31).
  - `isGithubUrl(u)`: starts with `https://github.com/`, else the URL is stored as null.
- `workflow.ts` (pure):
  - `generateWorkflow({ triggers, post_as })` returns exactly the text below, with the triggers and
    `DEVDIGEST_POST_AS` filled in.
  - `validateWorkflow(text)` → `{ ok } | { ok: false, rule, message }`. It enforces NFR-1, which is a
    superset of AC-13 (RV-6):
    - `yaml_invalid` (EC-8)
    - `trigger`: `on` is exactly `pull_request` with a non-empty subset of `CiTrigger` types, so
      `pull_request_target`, `workflow_run` and `issue_comment` are all rejected
    - `permissions`: top level exactly `contents: read` + `pull-requests: write`; a job-level
      `permissions` may not exceed them; `write-all` is rejected
    - `unpinned_action`: every `uses:` must be `owner/repo[/path]@<40 hex>`; `./…` and `docker://`
      are rejected
    - `untrusted_expression`: any `${{` inside a `run:` (the generated file has none)
    - `secret_literal`: `SECRET_PATTERNS` over the raw text
    - `secret_source`: `OPENROUTER_API_KEY` must be `${{ secrets.OPENROUTER_API_KEY }}`

  Generated workflow, the source of truth for AC-8–AC-12:
  ```yaml
  # Generated by DevDigest (Export to CI). Changes are checked again on export.
  name: DevDigest review
  on:
    pull_request:
      types: [opened, synchronize]
  permissions:
    contents: read
    pull-requests: write
  jobs:
    devdigest-review:
      name: devdigest-review
      runs-on: ubuntu-latest
      timeout-minutes: 15
      steps:
        - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
          with:
            persist-credentials: false
        - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
          with:
            node-version: 22
        - name: Run DevDigest agent
          run: node .devdigest/runner/index.js
          env:
            OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
            GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
            PR_NUMBER: ${{ github.event.pull_request.number }}
            DEVDIGEST_POST_AS: github_review
        - name: Upload result
          if: always()
          uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
          with:
            name: devdigest-result
            path: devdigest-result.json
            if-no-files-found: ignore
  ```
  `setup-node` pins the Node version, so the job doesn't depend on whatever Node the runner image
  has **[P]**.
- `ports.ts`:
  - `CiStore` (the repository)
  - `CiGitHub` = `Pick<GitHubClient, 'commitFiles'|'openPullRequest'|'findOpenPr'|'listWorkflowRuns'|'listArtifacts'|'downloadArtifact'>`,
    resolved lazily (`() => Promise<CiGitHub>`), so a missing token becomes a reason, not a crash
  - `RunnerBundleSource.read(): Promise<{ path, bytes }[] | null>`
  - `CiArchive { zip(files): Uint8Array; readEntry(zip, name, maxBytes): { status, text? } }`
- `repository.ts` (Drizzle), every query scoped by `workspace_id`, a miss → `NotFoundError`. It
  provides:
  - the agent; its enabled skills in link order (via `c.skillsRepo`, as evals does); workspace
    `memory` rows; the repo by id
  - `upsertInstallation`
  - installations: per agent or workspace, with the latest run, and `superseded` = not the most
    recently `updated_at` row for its repo (RV-7 **[P]**)
  - `knownRunIds(ids)` and `findPrId(repo, number)`
  - `recordRun`: in one transaction, `INSERT ci_runs … ON CONFLICT DO NOTHING RETURNING id`; only
    when a row comes back, insert the `agent_runs` row and set `agent_run_id` (AC-28, EC-14)
  - `listRuns(agentId?, limit)`: newest first, joined to `agents` for the name
- `service.ts`:
  - `CiExportService.export(ws, agentId, input)`:
    1. Load the agent and the repo (404).
    2. A `target` other than `gha` → 422 `coming_soon`.
    3. Read the runner bundle. `null` → 503 `ci_runner_missing` with `RUNNER_BUILD_HINT` (AC-4a).
    4. Build the files in AC-4 order: manifest, skills, memory, workflow, then `runner/*` from the
       bundle. Return the bundle hash and the warnings.

    Then by action:
    - `preview`: return with `installation: null`. No GitHub call and no DB write (AC-4, EC-9).
    - `open_pr` | `zip`:
      - `validateWorkflow(input.workflow)` → 422 with `details.rule` (AC-13)
      - `bundle_hash` ≠ the current hash → 409 `preview_stale` ("agent changed, preview again" **[P]**)
      - the workflow file = the reviewed text; every other file is regenerated on the server, so
        the client never supplies paths or contents
      - `zip`: `zip_base64`, then the upsert (AC-19)
      - `open_pr`: `commitFiles({ branch: CI_BRANCH, base: repo.defaultBranch })`, then
        `findOpenPr` ?? `openPullRequest`, then the upsert, then return `pr_url` (AC-17, AC-20, EC-5)
      - errors (AC-21) → 422 `github_token_missing` or 502 `github_error` with a reason, and no
        upsert. A 403/404 whose message names `workflow` gets the reason "the token needs the
        `workflow` scope (classic) or Workflows: write (fine-grained)" (RV-10).
  - `CiIngestService.refresh(ws, agentId?)`. For each non-superseded `gha` installation:
    1. `listWorkflowRuns(repo, WORKFLOW_FILE, { status: 'completed', perPage: 50 })`. A 404 (not
       merged yet) counts as 0 runs.
    2. Drop the known ids.
    3. If any run is new: `listArtifacts(repo, ARTIFACT_NAME)` → run id → `{ id, size, expired }`.
    4. Per new run: `size` ≤ 1 MB and not expired → `downloadArtifact` →
       `archive.readEntry('devdigest-result.json', 64 KB)` → `readResult` → `deriveCiStatus`.
       An expired artifact gets the reason "result artifact expired".
    5. `recordRun`. `pr_number` comes from `run.pull_requests[0]`, falling back to the artifact's.

    A GitHub error or missing token on one installation sets `degraded` to the first reason, and the
    other installations continue (AC-32). Calls: 2 list calls per installation plus 1 download per
    new run (RV-3), and running runs are never stored (RV-4).
- `routes.ts` (zod `params`/`body`/`response`, `getContext` workspace):
  - `POST /agents/:id/export-ci` → `CiExport` | 404 | 409 | 422 | 502 | 503
  - `GET /agents/:id/ci` → `AgentCi`, after `refresh(ws, agentId)`
  - `GET /ci/runs?limit` (≤ 100, default 50) → `CiRunList`, after `refresh(ws)`
  - wiring: `buildCiServices(c)`, registered in `modules/index.ts`
- Adapters:
  - `adapters/github/octokit.ts` + `MockGitHubClient` gain:
    - `listWorkflowRuns(repo, file, { status, perPage })` →
      `{ id, conclusion, html_url, run_started_at, updated_at, pull_requests: { number }[] }[]`
    - `listArtifacts(repo, name)` → `{ id, run_id, size_in_bytes, expired }[]`
    - `downloadArtifact(repo, id)` → `Uint8Array`

    They are declared on `GitHubClient` in **both** `vendor/shared/adapters.ts` copies.
  - `adapters/archive/ci-zip.ts` (`FflateCiArchive`: `zipSync`, and `unzipSync` with a `filter` on
    the name and `originalSize`, then the length checked again after inflating; in memory only, NFR-3)
  - `adapters/ci-runner/fs-bundle.ts` reads every file in `config.ciRunnerDir`.
  - The container gains `ciArchive` and `ciRunnerBundle`, plus `ContainerOverrides.ciRunnerBundle`
    for tests.
  - `config.ts` gains `DEVDIGEST_CI_RUNNER_DIR`, default `<cwd>/../agent-runner/dist`. It is
    documented in `server/README.md` by implement-spec.

### Client
- Hooks `client/src/lib/hooks/ci.ts`:
  - `ciKeys`
  - `useCiPreview()` and `useCiInstall()` (mutations; install invalidates the agent's CI data and
    the runs)
  - `useAgentCi(agentId)` and `useCiRuns()`, both with `staleTime: 60_000` and
    `refetchOnWindowFocus: false`, because each fetch calls GitHub. A Refresh button calls `refetch`.
- Pure `client/src/lib/ci.ts`: `statusLabelKey`, `safeGithubUrl`, `formatDuration`,
  `formatCost(null → '—')`, `filesCountLabel`. The ZIP download helper is `downloadBase64Zip`
  (`atob` → `Blob` → object URL → anchor click).
- `AgentEditor/_components/ExportWizard/` uses the kit `Modal`: a labelled dialog that keeps focus
  inside and closes on Escape (NFR-4). Inside it, `ExportWizardSteps` (Target, Preview, Configure,
  Install) and one `_components/<Step>/` folder per step:
  - Target: GitHub Actions selected; CircleCI, Jenkins and CLI are `disabled` + `aria-disabled` with
    "Coming soon" text. A repository `<select>` from the workspace's repos, preselecting the active
    one; with no repos it says why and disables Continue (EC-3).
  - Preview: the file list on the left. The right pane is read-only `<pre>` text, or a `<textarea>`
    for the workflow (marked "editable"). Warnings are shown, and the 422 rule message appears here
    (AC-13).
  - Configure: trigger chips (`reopened` off by default, G-2 **[P]**) and the post-as radio. A
    change re-runs preview; after a hand edit, a `confirm` asks before replacing it (AC-14). The
    secrets list has no status badges (G-3 **[P]**). The info box names `JOB_NAME` as the check to
    require (AC-15, G-7). With no trigger, Continue is disabled with the reason (AC-16).
  - Install: **Open a PR** / **Download ZIP** (G-6). `LiveLogStream` lines (branch → commit → PR)
    come from the request's phases, with Install disabled while it runs (AC-18). It ends with the PR
    link or the error, and the ZIP option stays available (AC-21). When another agent is installed
    on the repo, it warns that this replaces it (EC-6 **[P]**).
- `AgentEditor/_components/CiTab/`. `TABS` gains
  `{ key: 'ci', labelKey: 'editor.tabs.ci', icon: <existing IconName> }` (the message exists). The
  tab shows:
  - "Active in N repos"
  - the installation rows: repo, target, the latest run's status as text plus its age, with the
    `AutoTriggerStatus` pill reused **[P]**, and **Update CI config** per row (AC-25)
  - **Add to CI** and **Add repository**, which open the wizard (AC-1); the empty state (AC-22)
  - **Fail CI on**: a select saved with the existing agent `PATCH`, plus the "reaches CI after
    Update CI config" note (AC-24, EC-15)
  - the run history through the shared table (AC-23) and the `degraded` banner (AC-32)
- `client/src/components/ci-runs-table/CiRunsTable` is shared by the CI tab and the CI Runs page
  (S5). Columns: repo, PR #, agent ("deleted agent" when null), status text, findings, cost, duration
  and a GitHub link (only through `safeGithubUrl`). A mismatch shows the artifact's agent.
- `client/src/app/ci-runs/page.tsx` (Server Component; `activeKeyFor` already maps `/ci-runs`)
  renders `_components/CiRunsView/`: the table, a Refresh button, the `degraded` banner, and an
  empty state pointing to **Add to CI** (`/agents`) (AC-26, G-8).
- `vendor/ui/nav.ts` gains a `GLOBAL` section with `{ key: 'ci-runs', label: 'CI Runs', icon: …,
  href: '/ci-runs' }`. Multi-Agent Review adds the same section, so on rebase merge into its group
  (R17).
- Strings go in `messages/en/ci.json`, keeping the existing keys and adding the new ones.

### Untrusted inputs → where mitigated
| Input | Mitigation | Step / test |
|---|---|---|
| PR title, body, branch, labels, comments | the workflow passes only `github.event.pull_request.number`; `validateWorkflow` rejects any `${{` in `run:` | 2 (`ci-bundle` AC-11, AC-13 `untrusted_expression`) |
| A PR editing the workflow or `.devdigest/**` | `pull_request` only, read-only contents, `persist-credentials: false`; the runner strips `.devdigest/**` (unchanged) | 2 (`ci-bundle` AC-8, AC-9) |
| `devdigest-result.json` and its ZIP | size checked before download (1 MB) and the entry at 64 KB, in memory only, `safeParse`; its `agent` never attributes | 2 (`ci-ingest` AC-30, AC-31), 4 (`ci-runs.it` AC-30: oversized and malformed) |
| GitHub run data | `isGithubUrl` on the server and `safeGithubUrl` on the client; rendered as text | 2, 4, 8 (`CiRunsTable`: a `javascript:` URL gets no link) |
| Skill and agent names | `slugify`/`uniqueSlugs`; every path starts `.devdigest/` | 2 (`ci-bundle` EC-2: `../../x`, emoji, duplicates) |
| The hand-edited workflow | `validateWorkflow` before any GitHub write; the client never sends paths or other files | 3 (`ci-export.it` AC-13, one case per rule; no `commitFiles` call) |
| Secrets | the bundle never reads `SecretsProvider`; secret literals → 422 | 3 (`ci-export.it` AC-6 with sentinel secrets) |

## Steps
### 1 [x] Bring in agent-runner; CI contracts in both shared copies; schema and migration
- Lane: main · After: —
- Files:
  - `agent-runner/**` (new, from `upstream/lesson-7-lab/agent-runner`, unchanged)
  - contracts: `{server,client}/src/vendor/shared/contracts/ci.ts` (new);
    `{server,client}/src/vendor/shared/contracts/eval-ci.ts` (change: section removed);
    `{server,client}/src/vendor/shared/index.ts` (change)
  - schema: `server/src/db/schema/ci.ts` (change);
    `server/src/db/migrations/0017_ci_export.sql` + `meta/_journal.json` + `meta/0017_snapshot.json` (new / change)
  - records: `server/src/modules/_shared/records.ts`, `server/src/db/rows.ts` (change)
  - tests: `server/test/ci-contracts.test.ts` (new)
- Skills: zod, postgresql-table-design, drizzle-orm-patterns, unit-testing, typescript-expert
- Do: The prerequisite, contracts and tables as in Design. `ci-contracts` compares the two `ci.ts`
  files with `readFileSync` (root INSIGHTS 2026-12-10). It also parses one fixture of each
  contract, and checks that a `buildManifest`-shaped fixture parses with `AgentManifest`.
- Check:
  - `cd agent-runner && pnpm install && pnpm typecheck && pnpm test && pnpm build`
  - `cd server && pnpm typecheck && pnpm lint:arch && pnpm exec vitest run ci-contracts contracts && pnpm db:migrate`
  - `cd client && pnpm typecheck`

### 2 [x] Pure bundle, workflow and ingest helpers, tests first
- Lane: server · After: 1
- Files: `server/src/modules/ci/{constants,helpers,workflow}.ts` (new), `server/{package.json,pnpm-lock.yaml}` (change: `yaml`),
  `server/test/ci-bundle.test.ts`, `server/test/ci-ingest.test.ts` (new)
- Skills: onion-architecture, unit-testing, typescript-expert, security
- Do: Write the tests first, named `AC-n: …`:
  - `ci-bundle`:
    - AC-7: 0 and 2 rows
    - AC-8, AC-9, AC-10 (regex over every `uses:`), AC-11, AC-12 on the parsed generated YAML, for
      each trigger and post-as combination
    - AC-13: `validateWorkflow` with one failing input per rule (`yaml_invalid`, `trigger` for each
      of `pull_request_target` / `workflow_run` / `issue_comment`, `permissions` top-level and
      job-level, `unpinned_action` with a tag / `./` / `docker://`, `untrusted_expression`,
      `secret_literal`, `secret_source`); the generated workflow passes
    - EC-1, EC-2
  - `ci-ingest`:
    - AC-29: the four-row table plus `cancelled`
    - AC-30: too large, non-JSON, schema fail
    - AC-31: mismatch
    - `isGithubUrl`

  Then the helpers.
- Check: `cd server && pnpm exec vitest run ci-bundle ci-ingest && pnpm lint:arch && pnpm typecheck`

### 3 [x] Export route: preview, open a PR on `devdigest/ci`, ZIP, installation upsert
- Lane: server · After: 2
- Files:
  - module: `server/src/modules/ci/{ports,repository,service,routes}.ts` (new), `server/src/modules/index.ts` (change)
  - adapters: `server/src/adapters/archive/ci-zip.ts`, `server/src/adapters/ci-runner/fs-bundle.ts` (new)
  - platform: `server/src/platform/{container,config}.ts` (change)
  - test: `server/test/ci-export.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, security, zod
- Do: The `CiExportService` part of Design. The tests use `overrides.ciRunnerBundle` (a 3-file fake
  bundle, or `null`) and a `MockGitHubClient` that records calls:
  - AC-4: preview lists the files in order, the manifest parses, no GitHub call, no installation row
  - AC-4a: 503 with the hint, no files
  - AC-6: sentinel secrets and GitHub token in `MockSecretsProvider`, absent from every file
  - AC-13: one 422 per rule, no `commitFiles`
  - AC-17: a branch `devdigest/ci` from the default branch only; an installation row
  - EC-4: default branch `trunk`
  - AC-19: unzipping `zip_base64` gives exactly the preview's paths and contents; no GitHub call
  - AC-20 and EC-5: an existing PR is returned and not reopened
  - AC-21: no token, a 403 `workflow`-scope error, a 500 → reason, no installation
  - AC-24: `PATCH ci_fail_on` → the next preview's manifest carries it
  - 409 on a stale `bundle_hash`; 422 for `circle`; 404 for another workspace's agent or repo
- Check: `cd server && pnpm exec vitest run ci-export.it ci-bundle && pnpm lint:arch && pnpm typecheck`

### 4 [x] Ingest on refresh: GitHub run and artifact adapter methods, `GET /ci/runs`, `GET /agents/:id/ci`
- Lane: server · After: 3
- Files:
  - module: `server/src/modules/ci/{ports,repository,service,routes}.ts` (change)
  - adapters: `server/src/adapters/github/octokit.ts`, `server/src/adapters/mocks.ts` (change)
  - ports: `{server,client}/src/vendor/shared/adapters.ts` (change: three `GitHubClient` methods)
  - test: `server/test/ci-runs.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, security, unit-testing
- Do: The `CiIngestService` and its two routes as in Design. The mock GitHub serves runs and a real
  fflate-zipped artifact. Tests:
  - AC-26: route order and fields
  - AC-27: one `ci_runs` row and one `agent_runs` row with `source='ci'`, `pr_id` for an imported
    PR and null otherwise (EC-10)
  - AC-28: two refreshes, and two concurrent ones (EC-14) → one row each
  - AC-29: runs with and without an artifact
  - AC-30: a 2 MB artifact is not downloaded; a 70 KB entry or malformed JSON → `failed`, and the
    next run is still ingested
  - AC-31: through the API
  - AC-32: the token missing or a 403 → stored runs plus `degraded`
  - EC-11: the agent deleted → the run is kept with `agent_name` null
  - RV-7: a superseded installation is not listed
  - NFR-2: call counts (2 list calls per installation, downloads = new runs, 0 calls on a refresh
    with nothing new)
- Check: `cd server && pnpm exec vitest run ci-runs.it ci-export.it ci-ingest && pnpm lint:arch && pnpm typecheck`

### 5 [x] Client hooks, pure helpers, and the wizard's Target, Preview and Configure steps
- Lane: client · After: 1
- Files:
  - hooks and helpers: `client/src/lib/hooks/ci.ts`, `client/src/lib/ci.ts` + `ci.test.ts` (new)
  - wizard: `client/src/app/agents/[id]/_components/AgentEditor/_components/ExportWizard/**` (new:
    `ExportWizard` plus `TargetStep`, `PreviewStep`, `ConfigureStep`, each with
    `index.ts`/`styles.ts`/test)
  - strings: `client/messages/en/ci.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing, zod
- Do: As in Design (fetch mocked, `fireEvent`). Tests:
  - AC-2: the disabled targets can't be selected by click or keyboard
  - AC-3 and EC-3
  - AC-5: list plus pane; only the workflow is editable
  - AC-13: a 422 rule message on Preview
  - AC-14: a change triggers a new preview POST; after an edit, `confirm` is asked and a refusal
    keeps the edit
  - AC-15: the secrets list and `devdigest-review`
  - AC-16
  - NFR-4: dialog role and label, Escape closes, focus stays inside
- Check: `cd client && pnpm exec vitest run ExportWizard TargetStep PreviewStep ConfigureStep ci.test architecture && pnpm typecheck`

### 6 [x] Install step: open a PR with a live log, or download the ZIP
- Lane: client · After: 5
- Files: `…/ExportWizard/_components/InstallStep/{InstallStep.tsx,index.ts,styles.ts,InstallStep.test.tsx}` (new),
  `…/ExportWizard/ExportWizard.tsx` (change), `client/src/lib/ci.ts` + test (change: `downloadBase64Zip`),
  `client/messages/en/ci.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing
- Do: As in Design. Tests:
  - AC-18: while the request is pending, Install is disabled and the log shows its lines; then the PR
    link appears
  - AC-19: `URL.createObjectURL` stubbed; the body has `action:'zip'`, the reviewed workflow and
    `bundle_hash`
  - AC-21: the reason is shown and Download ZIP stays enabled
  - EC-6: the replace warning
- Check: `cd client && pnpm exec vitest run InstallStep ExportWizard ci.test architecture && pnpm typecheck`

### 7 [x] CI tab on the agent page, with the shared runs table
- Lane: client · After: 6
- Files:
  - editor: `client/src/app/agents/[id]/_components/AgentEditor/{constants.ts,AgentEditor.tsx,AgentEditor.test.tsx}` (change)
  - tab: `…/AgentEditor/_components/CiTab/{CiTab.tsx,index.ts,styles.ts,CiTab.test.tsx}` (new)
  - table: `client/src/components/ci-runs-table/{CiRunsTable.tsx,index.ts,styles.ts,CiRunsTable.test.tsx}` (new)
  - strings: `client/messages/en/{ci,agents}.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, unit-testing
- Do: As in Design. Tests:
  - AC-1: both entry points open the wizard with the four labels
  - AC-22: count, rows, status as text, age (a fixed `now`, client INSIGHTS 2026-11-27); empty state
  - AC-23: newest first
  - AC-24: Fail CI on → PATCH body, and the note
  - AC-25: Update CI config opens the wizard with that repo
  - AC-32: banner
  - `CiRunsTable`: "deleted agent", `—` cost, the mismatch note, no link for a non-GitHub URL
- Check: `cd client && pnpm exec vitest run CiTab CiRunsTable AgentEditor architecture && pnpm typecheck`

### 8 [x] CI Runs page and the sidebar entry
- Lane: client · After: 7
- Files: `client/src/vendor/ui/nav.ts` (change), `client/src/app/ci-runs/page.tsx` (new),
  `client/src/app/ci-runs/_components/CiRunsView/{CiRunsView.tsx,index.ts,styles.ts,CiRunsView.test.tsx}` (new),
  `client/src/test/ci-nav.test.tsx` (new), `client/messages/en/ci.json` (change)
- Skills: frontend-ui-architecture, next-best-practices, react-best-practices, react-testing-library
- Do: As in Design. Tests:
  - AC-26: the columns, status as text, the link, the empty state pointing to Add to CI
  - AC-32: banner with the stored rows
  - Refresh calls `refetch`
  - AC-33: `Sidebar` renders "CI Runs" → `/ci-runs`, and `activeKeyFor('/ci-runs')`
- Check: `cd client && pnpm exec vitest run CiRunsView ci-nav architecture && pnpm typecheck && pnpm build`

## Verification
Server tests and client component tests are named `AC-n: …`, so `-t "AC-n:"` selects exactly one
criterion. R18: also `cd server && pnpm typecheck && pnpm verify:l06` (L06 regression; this feature
adds no model call) and `cd agent-runner && pnpm typecheck && pnpm test`.

| AC | Command |
|---|---|
| AC-1 | `cd client && pnpm exec vitest run CiTab -t "AC-1:"` |
| AC-2 | `cd client && pnpm exec vitest run TargetStep -t "AC-2:"` |
| AC-3 | `cd client && pnpm exec vitest run TargetStep -t "AC-3:"` |
| AC-4 | `cd server && pnpm exec vitest run ci-export.it -t "AC-4:"` |
| AC-4a | `cd server && pnpm exec vitest run ci-export.it -t "AC-4a:"` |
| AC-5 | `cd client && pnpm exec vitest run PreviewStep -t "AC-5:"` |
| AC-6 | `cd server && pnpm exec vitest run ci-export.it -t "AC-6:"` |
| AC-7 | `cd server && pnpm exec vitest run ci-bundle -t "AC-7:"` |
| AC-8 | `cd server && pnpm exec vitest run ci-bundle -t "AC-8:"` |
| AC-9 | `cd server && pnpm exec vitest run ci-bundle -t "AC-9:"` |
| AC-10 | `cd server && pnpm exec vitest run ci-bundle -t "AC-10:"` |
| AC-11 | `cd server && pnpm exec vitest run ci-bundle -t "AC-11:"` |
| AC-12 | `cd server && pnpm exec vitest run ci-bundle -t "AC-12:"` |
| AC-13 | `cd server && pnpm exec vitest run ci-bundle ci-export.it -t "AC-13:"` · `cd client && pnpm exec vitest run PreviewStep -t "AC-13:"` |
| AC-14 | `cd client && pnpm exec vitest run ConfigureStep -t "AC-14:"` |
| AC-15 | `cd client && pnpm exec vitest run ConfigureStep -t "AC-15:"` |
| AC-16 | `cd client && pnpm exec vitest run ConfigureStep -t "AC-16:"` |
| AC-17 | `cd server && pnpm exec vitest run ci-export.it -t "AC-17:"` |
| AC-18 | `cd client && pnpm exec vitest run InstallStep -t "AC-18:"` |
| AC-19 | `cd server && pnpm exec vitest run ci-export.it -t "AC-19:"` · `cd client && pnpm exec vitest run InstallStep -t "AC-19:"` |
| AC-20 | `cd server && pnpm exec vitest run ci-export.it -t "AC-20:"` |
| AC-21 | `cd server && pnpm exec vitest run ci-export.it -t "AC-21:"` · `cd client && pnpm exec vitest run InstallStep -t "AC-21:"` |
| AC-22 | `cd client && pnpm exec vitest run CiTab -t "AC-22:"` |
| AC-23 | `cd client && pnpm exec vitest run CiTab -t "AC-23:"` |
| AC-24 | `cd client && pnpm exec vitest run CiTab -t "AC-24:"` · `cd server && pnpm exec vitest run ci-export.it -t "AC-24:"` |
| AC-25 | `cd client && pnpm exec vitest run CiTab -t "AC-25:"` |
| AC-26 | `cd client && pnpm exec vitest run CiRunsView -t "AC-26:"` · `cd server && pnpm exec vitest run ci-runs.it -t "AC-26:"` |
| AC-27 | `cd server && pnpm exec vitest run ci-runs.it -t "AC-27:"` |
| AC-28 | `cd server && pnpm exec vitest run ci-runs.it -t "AC-28:"` |
| AC-29 | `cd server && pnpm exec vitest run ci-ingest ci-runs.it -t "AC-29:"` |
| AC-30 | `cd server && pnpm exec vitest run ci-ingest ci-runs.it -t "AC-30:"` |
| AC-31 | `cd server && pnpm exec vitest run ci-ingest ci-runs.it -t "AC-31:"` |
| AC-32 | `cd server && pnpm exec vitest run ci-runs.it -t "AC-32:"` · `cd client && pnpm exec vitest run CiTab CiRunsView -t "AC-32:"` |
| AC-33 | `cd client && pnpm exec vitest run ci-nav -t "AC-33:"` |
| AC-34 | *(manual)* On a test repository, with `OPENROUTER_API_KEY` set:<br>1. Install with Open a PR and merge it.<br>2. Open a PR. The review (or comment, or only the check result for `none`) appears. Screenshot it. |
| AC-35 | *(manual)* With Fail CI on = `critical` and `devdigest-review` a required check, open a PR with a planted secret. The check fails and GitHub blocks the merge. Screenshot it. |
| AC-36 | *(manual)* Download the job log and the `devdigest-result` artifact of the AC-34 run. `grep -F` for the key's `sk-or-v1-` prefix, its value and the `GITHUB_TOKEN` value finds nothing. |
| AC-37 | *(manual)* After AC-34, Refresh on CI Runs shows the run, and its link opens the GitHub Actions run. |

## Later
- A CI workflow for `agent-runner/` tests (`.github/workflows/`, see TESTING.md). `scripts/dev.sh`
  could also build the runner, so AC-4a never shows locally.
- More than one agent per repository (a workflow path per agent), plus CircleCI, Jenkins and CLI
  generators (Non-goals).
- Re-checking stored runs, so a `running` status could be shown (RV-4).
- Ingesting more than the newest 50 runs per refresh (RV-3).

## Open findings
Recommendations to the spec, for `/spec-creator`. `[-]`: not code findings; the owner accepted all of
them as non-blocking on 2026-12-15, and the wording goes to `/spec-creator`. The plan follows the
spec except where a line says otherwise.
- [-] F0.1 spec: SPEC-04 is also `multi-agent-review.md`'s ID (sibling worktree). Renumber this
  spec to SPEC-05. — header (RV-1)
- [-] F0.2 spec: the built runner is 3 files (`index.js`, `240.index.js`, `package.json`), and the
  file count depends on the skills. Reword AC-4 and R23 as "every file of `agent-runner/dist` under
  `.devdigest/runner/`"; the plan ships all of them. — AC-4, R23 (RV-2)
- [-] F0.3 spec: NFR-2's "1 list call per installation" is impossible. Make it 2 list calls plus
  1 download per new run, newest 50 per refresh. — NFR-2, EC-13 (RV-3)
- [-] F0.4 spec: AC-29 maps in-progress runs to `running`, but AC-27 ingests completed runs only.
  Drop `running`, or require stored running runs to be re-checked. — AC-27, AC-29 (RV-4)
- [-] F0.5 spec: memory.jsonl takes "the workspace's memory rows", which includes other repos'
  repo-scoped memory. Limit it to `global`/`team` rows plus the target repo's. — AC-7, R24 (RV-5)
- [-] F0.6 spec: AC-13 lists 4 rules; NFR-1 requires rejecting any edit that breaks AC-8–AC-11.
  Align AC-13 with NFR-1; the plan enforces NFR-1. — AC-13 (RV-6)
- [-] F0.7 spec: with two installations on one repo (EC-6), ingest must use the most recently
  exported one (plan **[P]**). Also say whether "Active in N repos" counts superseded installations.
  — EC-6, AC-22, AC-27 (RV-7)
- [-] F0.8 spec: a CI `agent_runs` row with `pr_id` shows in that PR's run history and cost. The
  owner accepted this; record it next to R15. — AC-27, R15 (RV-8)
- [-] F0.9 spec: CI always calls OpenRouter, so an `openai`/`anthropic` agent fails there. Add a
  criterion for the Preview warning (plan **[P]**). — AC-4 (RV-9)
- [-] F0.10 spec: writing `.github/workflows/*` needs the token's `workflow` scope. Name it in
  AC-21's reasons and in Configure's instructions. — AC-21, AC-15 (RV-10)
