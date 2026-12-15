# Export to CI — run a reviewer agent in a repository's GitHub Actions
- **Spec ID:** SPEC-04 · **Status:** done
- **Supersedes:** none (the `ci_installations` / `ci_runs` tables and the `eval-ci.ts` Export-to-CI
  contracts come from the template; no earlier spec decided them)
- **Milestone:** L07 lab (no roadmap number yet) · **Packages:** server, client (+ both
  `@devdigest/shared` copies); reuses `agent-runner` and `reviewer-core` unchanged
- **Owner:** Eduard Pershyn · **Branch:** `feature/export-to-ci`
- **Merge order:** second, after Multi-Agent Review (R17). Shared files are listed under
  Module Interactions → Shared files.
- **Plan:** [export-to-ci.plan.md](export-to-ci.plan.md) (written by implementation-planner once the Specification is approved)

# Specification
<!-- Written by spec-creator. Rules: .claude/skills/spec-creator/reference.md -->

## Problem & Motivation
A workspace owner tunes a reviewer agent in the studio (prompt, model, skills, `ci_fail_on`), but it
only reviews PRs while their laptop runs the studio and someone clicks **Review**. Teammates never see
it, and nothing stops a PR with a critical finding from merging. The engine is already pure and
portable: `reviewer-core` has no DB or GitHub access, and the `agent-runner` CLI (upstream
`lesson-7-lab/agent-runner`) runs the same pipeline inside a target repository's GitHub Actions,
reads a checked-in manifest, posts the review, writes `devdigest-result.json` and exits non-zero when
the deterministic gate fires. What is missing is the studio side: a guided way to put an agent's
files into a repository safely, and a way to see what those CI runs did. The schema already holds
empty `ci_installations` / `ci_runs` tables, `agents.ci_fail_on`, `agent_runs.source ('local'|'ci')`,
and the `CiExportInput`, `CiExport`, `CiInstallation`, `CiRun`, `CiResultArtifact` and
`AgentManifest` contracts. The GitHub adapter already has `commitFiles`, `openPullRequest` and
`findOpenPr`. The owner asked for the simplest version first; it will be iterated once real usage
is known.

## Requirements
From the owner's brief (2026-12-15).
- R1 An **Add to CI** button opens an Export Wizard with four steps, Target → Preview → Configure →
  Install, built on the existing `ExportWizardSteps` scaffold.
- R2 Target offers GitHub Actions. CircleCI, Jenkins and Generic CLI are shown disabled with a
  "Coming soon" label while their generators are not available.
- R3 Preview lists the manifest, the skills, `.devdigest/memory.jsonl` and an editable
  `.github/workflows/devdigest-review.yml`; the user can review and edit the generated workflow
  before a PR is created.
- R4 Configure sets the `pull_request` events (`opened`, `synchronize`) and the publishing method:
  GitHub review, PR comment, or exit code only.
- R5 Install creates a separate `devdigest/ci` branch and opens a PR instead of writing to `main`;
  alternatively the user downloads the files as a ZIP archive.
- R6 The agent page gains a **CI** tab with the agent's installations, its run history and the
  **Fail CI on** setting; the user sees how many repositories the agent is active in and the status
  of its latest run.
- R7 A **CI Runs** page lists every CI run with repository, PR, agent, status, findings, cost,
  duration and a link to the GitHub Actions job.
- R8 Ingest records each CI run in `agent_runs` with `source='ci'`. Results are accepted only through
  an authenticated channel, and `devdigest-result.json` is validated against its schema.
- R9 Reuse, do not rewrite: the `agent-runner` package (unmodified), the `ci/` module (manifest,
  workflow, ingest), the `ci_installations` and `ci_runs` tables, the `eval-ci.ts` contract,
  `LiveLogStream` and `AutoTriggerStatus`. Neither `agent-runner/` nor a server `ci/` module exists
  on this branch; R21 decides how.
- R10 The generated workflow's permissions are limited to `contents: read` and `pull-requests: write`.
- R11 `OPENROUTER_API_KEY` comes only from GitHub Secrets and never appears in the manifest, logs or
  artifacts.
- R12 The workflow does not use `pull_request_target`.
- R13 PR text, branch names and comments are treated as untrusted input.
- R14 External actions are pinned to full commit SHAs.
- R15 Scope: `ci/`, its routes, CI Runs and the agent's CI tab. The multi-run service and the PR feed
  are not touched.
- R16 Done when: a test PR receives an agent result; a CRITICAL finding fails the required check; no
  secret appears in logs or artifacts; the run is visible in CI Runs with a link to GitHub Actions.
- R17 The feature merges second, after Multi-Agent Review, because ingest reads finding attribution.
  Shared files (navigation) are listed separately.
- R18 Verification: `pnpm typecheck`, the CI module tests and the relevant L06 evals.
- R19 The implementation stays simple; it is iterated later once user needs are known.
- R20 The CI review uses the same engine as a local review (from US-1 of the brief).
- R21 2026-12-15 (Q-1): `agent-runner/` is brought in unchanged from
  `upstream/lesson-7-lab/agent-runner` as a prerequisite; the server `ci/` module is new code defined
  by this spec.
- R22 2026-12-15 (Q-2): the authenticated channel is a pull: on refresh the studio lists the
  workflow's runs and downloads their result artifacts through the GitHub API with its stored token.
  GitHub never calls the studio.
- R23 2026-12-15 (Q-3): the workflow runs the built runner committed as `.devdigest/runner/index.js`
  with `node`; no published action. The bundle has 6 files.
- R24 2026-12-15 (Q-4): `.devdigest/memory.jsonl` holds the workspace's `memory` rows as JSON Lines
  (an empty file when there are none); it is informational, the runner does not read it.
- R25 2026-12-15 (Q-5): ingest attributes each run to the installation's agent and reads nothing else
  from Multi-Agent Review; the merge order protects the shared files.

## Goals / Non-goals
- Goal: from the agent page, in four steps, a reviewer agent ends up as an open PR (or a ZIP) in an
  imported GitHub repository; once merged, every `opened` / `synchronize` PR there is reviewed by the
  same `reviewer-core` pipeline, and a CRITICAL finding can block the merge through a required check.
- Goal: every CI run of every agent is visible in the studio with its status, findings count, cost,
  duration and a link to the job, without giving GitHub any way to call the studio.
- Non-goal: CircleCI, Jenkins and Generic CLI generators — R2 shows them disabled only.
- Non-goal: changing `agent-runner` or `reviewer-core` — R9, R20; the runner is consumed as a built
  bundle.
- Non-goal: a GitHub App, webhooks or a hosted studio endpoint — the studio is local-first; blocking
  uses the workflow's exit code plus branch protection (R22).
- Non-goal: creating the `OPENROUTER_API_KEY` repository secret or the branch-protection rule for the
  user — that needs admin scopes the stored token may not have; the wizard tells the user what to set.
- Non-goal: storing CI findings as `findings` rows or showing them in the PR feed — R15; the
  artifact carries counts only, and the findings live on the GitHub PR.
- Non-goal: more than one agent per repository in this version — the workflow path is fixed by R3
  (EC-6) **[P]**.
- Non-goal: the **Stats** tab, **Memory**, **Agent Performance** and **Multi-Agent Review** entries
  seen in the designs — other features.
- Non-goal: live streaming of a CI job's log — GitHub Actions already shows it; the studio links to it.
- Out: R15 — a scope rule, met by the Non-goals above and the Shared files list.
- Out: R17 — a merge-order rule; recorded in the header and Module Interactions, nothing to test.
- Out: R18 — the verification commands; `implementation-planner` puts them in the plan's
  Verification table.
- Out: R19 — a process rule; it shapes the Non-goals and the **[P]** items.

## User Stories
- US-1 As an engineer, I want to deploy an agent to my repository's GitHub Actions through a wizard,
  so that it reviews every PR automatically with the same engine as locally. (from R1, R2, R4, R20)
- US-2 As an engineer, I want to review and edit the generated workflow before a PR is created, so
  that nothing lands in my repository that I haven't seen. (from R3)
- US-3 As an engineer, I want to either open a PR with the files or download them as a ZIP, so that I
  can install the review however my repository's rules require. (from R5)
- US-4 As an engineer, I want the agent page to show how many repositories the agent is active in and
  its latest run status, so that I know where it runs and whether it works. (from R6)
- US-5 As an engineer, I want every CI run on a CI Runs page, and a CRITICAL finding to block the merge
  through a required check, so that CI review is visible and enforced. (from R7, R8, R16)
- US-6 As a repository owner, I want the generated workflow to be locked down (minimal permissions,
  pinned actions, secrets only from GitHub Secrets, no `pull_request_target`), so that a PR cannot use
  the review job to steal a key or write to the repository. (from R10–R14)

## Acceptance Criteria (EARS)
Entry and Target
- AC-1 The agent page's **CI** tab повинна (shall) show an **Add to CI** button and an **Add
  repository** row, both of which open the Export Wizard for that agent with its four steps labelled
  Target, Preview, Configure, Install in `ExportWizardSteps`. (covers R1, US-1) — Verify: component.
- AC-2 КОЛИ the Export Wizard opens on Target, it повинна (shall) show GitHub Actions selectable and
  selected, and CircleCI, Jenkins and Generic CLI disabled with a "Coming soon" label, because no
  generator exists for them. (covers R2, US-1) — Verify: component: the three are not selectable
  by mouse or keyboard.
- AC-3 The Target step повинна (shall) let the user pick the target repository from the workspace's
  imported repositories, preselecting the active one. (covers R1, R5, US-1) — Verify: component. **[P]**

Preview
- AC-4 КОЛИ the user continues to Preview, the CI export route повинна (shall) return, without any
  GitHub write, the bundle files: `.devdigest/agents/<agent-slug>.yaml` (the agent as an
  `AgentManifest`: name, provider, model, system prompt, skill slugs, strategy, `ci_fail_on`), one
  `.devdigest/skills/<skill-slug>.md` per enabled skill in link order, `.devdigest/memory.jsonl`, and
  `.github/workflows/devdigest-review.yml`, and the built runner `.devdigest/runner/index.js`.
  (covers R3, R9, R21, R23, US-2) — Verify: integration: file list and manifest parses with
  `AgentManifest`.
- AC-4a ЯКЩО the built runner bundle is not available to the server, ТОДІ the CI export route повинна
  (shall) reply with a reason that names the build command and return no files. (covers R21, R23,
  US-1) — Verify: integration: bundle path missing → error.
- AC-5 The Preview step повинна (shall) list the files on the left and show the selected file's text on
  the right; the workflow file повинна (shall) be marked editable and be editable in place, and every
  other file read-only. (covers R3, US-2) — Verify: component.
- AC-6 The generated manifest, skills and memory files повинна (shall) contain no API key, token or
  value read from the secrets store. (covers R11, US-6) — Verify: unit: with a fake secrets store
  holding sentinel values, no generated file contains a sentinel.
- AC-7 `.devdigest/memory.jsonl` повинна (shall) hold the workspace's `memory` rows as JSON Lines, one
  row per line, and be an empty file when there are none. (covers R3, R24, US-2) — Verify: unit: 0
  and 2 rows.

Generated workflow (security)
- AC-8 The generated workflow повинна (shall) trigger only on `pull_request` with the event types chosen
  in Configure, and повинна (shall) not contain `pull_request_target`, `workflow_run` or
  `issue_comment`. (covers R4, R12, US-6) — Verify: unit: parse the YAML; check `on`.
- AC-9 The generated workflow повинна (shall) declare top-level `permissions` with exactly
  `contents: read` and `pull-requests: write`. (covers R10, US-6) — Verify: unit: parsed YAML.
- AC-10 Every `uses:` in the generated workflow повинна (shall) reference a third-party action by a
  40-character commit SHA, with the version tag only in a trailing comment. (covers R14, US-6) —
  Verify: unit: regex over each `uses:`.
- AC-11 The generated workflow повинна (shall) pass `OPENROUTER_API_KEY` only as
  `${{ secrets.OPENROUTER_API_KEY }}` in the runner step's `env`, and pass PR data to the runner only as
  the numeric `github.event.pull_request.number`; no `${{ }}` expression in a `run:` script повинна
  (shall) read PR title, body, branch name, labels or comments. (covers R11, R13, US-6) — Verify: unit.
- AC-12 The generated workflow повинна (shall) upload `devdigest-result.json` as an artifact named
  `devdigest-result` and nothing else, under a fixed job name that the Configure step shows as the
  check to mark required. (covers R7, R8, R16, US-5) — Verify: unit. **[P]**
- AC-13 ЯКЩО the workflow text sent to Install contains `pull_request_target`, a `uses:` not pinned to a
  40-character SHA, a `permissions` entry beyond those of AC-9, or a literal that looks like an
  OpenRouter or GitHub key, ТОДІ the CI export route повинна (shall) reply 422 with the rule broken and
  write nothing, and the wizard повинна (shall) show the reason on the Preview step. (covers R10, R11,
  R12, R14, US-2, US-6) — Verify: integration: one case per rule. **[P]**

Configure
- AC-14 The Configure step повинна (shall) offer the trigger events `opened` and `synchronize`, both on
  by default, and the publishing method GitHub review (default), PR comment, or none (exit code
  only); changing either повинна (shall) regenerate the workflow, and ЯКЩО the workflow was edited
  by hand, ТОДІ the step повинна (shall) ask before replacing the edit. (covers R4, US-1) —
  Verify: component. **[P]** for the overwrite prompt.
- AC-15 The Configure step повинна (shall) list the secrets the workflow expects —
  `OPENROUTER_API_KEY` (set by the user in the repository's Actions secrets) and `GITHUB_TOKEN`
  (provided by Actions) — and state that a merge is blocked by setting **Fail CI on** and marking the
  job of AC-12 as a required status check in branch protection. (covers R11, R16, US-5) — Verify:
  component.
- AC-16 ЯКЩО no trigger event is selected, ТОДІ the Configure step повинна (shall) disable Continue and
  say why. (covers R4, US-1) — Verify: component.

Install
- AC-17 КОЛИ the user chooses **Open a PR** and clicks Install, the CI export route повинна (shall)
  commit the reviewed files to the branch `devdigest/ci` created from the repository's default
  branch, open a PR titled "Add DevDigest CI review" from it into the default branch, record a
  `ci_installations` row (agent, repo, `gha`) and reply with the PR URL; it повинна (shall) never
  write to the default branch. (covers R5, US-3) — Verify: integration with a fake GitHub adapter:
  calls go to `devdigest/ci` only.
- AC-18 ПОКИ the install request runs, the Install step повинна (shall) show its progress in
  `LiveLogStream` (branch, commit, PR) and disable Install; КОЛИ it ends, it повинна (shall) show the
  PR link or the error. (covers R5, R9, US-3) — Verify: component. **[P]**
- AC-19 КОЛИ the user chooses **Download ZIP** and clicks Install, the wizard повинна (shall) download a
  ZIP holding exactly the reviewed files at their paths and record the installation, with no GitHub
  write. (covers R5, US-3) — Verify: component + integration: archive entries equal the preview
  files. **[P]** for recording the installation.
- AC-20 ЯКЩО `devdigest/ci` already has an open PR, ТОДІ the CI export route повинна (shall) update that
  branch with the new files and return the existing PR's URL instead of opening a second PR.
  (covers R5, US-3) — Verify: integration.
- AC-21 ЯКЩО the GitHub token is missing, lacks write access, or GitHub fails, ТОДІ the CI export route
  повинна (shall) reply with the reason and record no installation, and the Install step повинна
  (shall) show the reason and keep the ZIP option available. (covers R5, US-3) — Verify: integration
  + component.

CI tab
- AC-22 КОЛИ the user opens an agent's **CI** tab, it повинна (shall) show "Active in N repos" (N =
  the agent's installations) and one row per installation with repository, target, the latest run's
  status as text and its age; with no installation it повинна (shall) show an empty state with
  **Add to CI**. (covers R6, R9, US-4) — Verify: component. **[P]** reuse `AutoTriggerStatus` for
  the pill.
- AC-23 The CI tab повинна (shall) show the agent's CI run history, newest first, with the columns of
  AC-26. (covers R6, US-4) — Verify: component.
- AC-24 The CI tab повинна (shall) show **Fail CI on** (`never`, `critical`, `warning`, `any`), saved to
  the agent; it повинна (shall) state that a change reaches CI only after **Update CI config**
  re-exports the files. (covers R6, R16, US-5) — Verify: component + integration (agent PATCH).
- AC-25 КОЛИ the user clicks **Update CI config** on the CI tab, the Export Wizard повинна (shall)
  open for the selected installation's repository. (covers R6, US-4) — Verify: component. **[P]**

CI Runs page and ingest
- AC-26 КОЛИ the user opens **CI Runs** from the sidebar, the page повинна (shall) list the workspace's
  CI runs newest first with repository, PR number, agent, status as text (not colour alone), findings
  count, cost (`—` when unknown), duration and a link to the GitHub Actions run; with none it повинна
  (shall) show an empty state that points to **Add to CI**. (covers R7, US-5) — Verify: component +
  integration (route).
- AC-27 КОЛИ the CI Runs page or the CI tab is opened or refreshed, the ingest повинна (shall) fetch
  new completed runs of `devdigest-review.yml` for each installation through the GitHub API with the
  stored token, and for each new run write one `ci_runs` row
  and one `agent_runs` row with `source='ci'`, the installation's agent, the PR when it is imported,
  status, findings count, blockers, cost and duration. (covers R7, R8, R22, US-5) — Verify: integration
  with a fake GitHub adapter.
- AC-28 The ingest повинна (shall) record a run at most once, keyed by its GitHub run id, however often
  it is refreshed. (covers R8, US-5) — Verify: integration: two refreshes → one row each.
- AC-29 The ingest повинна (shall) derive status from the run's conclusion and its artifact: success
  with an artifact → `succeeded` (`no_findings` when the count is 0); failure with an artifact →
  `failed` (gate triggered); failure without an artifact → `failed` with the reason "runner error, no
  result"; in progress → `running`. (covers R8, R16, US-5) — Verify: unit: table of the four.
- AC-30 ЯКЩО a `devdigest-result.json` is larger than the cap of NFR-3 or fails `CiResultArtifact`
  validation, ТОДІ the ingest повинна (shall) store no counts from it, record the run `failed` with the
  reason "invalid result artifact", and keep ingesting other runs. (covers R8, US-5) — Verify: unit +
  integration.
- AC-31 ЯКЩО the artifact's `agent` differs from the installation agent's manifest name, ТОДІ the
  ingest повинна (shall) attribute the run to the installation's agent and show the mismatch on the
  run. (covers R8, R25, US-5) — Verify: unit.
- AC-32 ЯКЩО GitHub is unreachable, rate-limited or the token is missing while ingesting, ТОДІ the CI
  Runs page and the CI tab повинна (shall) show the runs already stored with a `degraded` banner
  holding the reason. (covers R7, R8, US-5) — Verify: integration + component.
- AC-33 The sidebar повинна (shall) show a **CI Runs** entry that opens the CI Runs page. (covers R7,
  US-5) — Verify: component.

End to end (owner's acceptance)
- AC-34 КОЛИ a PR is opened in a repository with the merged bundle and the secret set, the workflow
  повинна (shall) run the agent and the PR повинна (shall) receive its review or comment, or only a
  check result when the method is none. (covers R16, R20, US-1) — Verify: manual: test PR, screenshot.
- AC-35 ДЕ **Fail CI on** is `critical` and the job is a required check, КОЛИ the agent reports a
  CRITICAL finding, the check повинна (shall) fail and GitHub повинна (shall) block the merge.
  (covers R16, US-5) — Verify: manual: test PR with a planted secret.
- AC-36 The job log and the uploaded artifact of a CI run повинна (shall) contain no value of
  `OPENROUTER_API_KEY` or `GITHUB_TOKEN`. (covers R11, R16, US-6) — Verify: manual: download the log
  and artifact, search for the key's prefix and value.
- AC-37 КОЛИ the run of AC-34 has finished, a refresh of the CI Runs page повинна (shall) show it with a
  working link to the GitHub Actions run. (covers R7, R16, US-5) — Verify: manual.

## Edge Cases
- EC-1 Agent has no skills → no `.devdigest/skills/` files; manifest `skills: []` (AC-4).
- EC-2 Two skills or an agent with the same slug after normalising names (spaces, non-ASCII) → slugs
  are made unique and stay inside `.devdigest/` (AC-4; Untrusted Inputs).
- EC-3 Workspace has no imported repository → Target shows that a repository must be imported first
  and disables Continue (AC-3).
- EC-4 Repository's default branch is not `main` → the branch and PR use the repository's default
  branch (AC-17).
- EC-5 `devdigest/ci` exists with an open PR → branch updated, same PR returned (AC-20); exists without
  an open PR → branch updated and a new PR opened (AC-17, AC-20).
- EC-6 The repository already has an installation of another agent → the wizard warns that the PR
  replaces `devdigest-review.yml` and the other agent stops reviewing there; the old installation is
  kept for its history (AC-17) **[P]**.
- EC-7 Fork PRs → GitHub withholds secrets on `pull_request` from forks, the runner fails before review,
  no artifact; ingest records `failed` "runner error, no result" (AC-29). This version does not review
  fork PRs.
- EC-8 The user edits the workflow into invalid YAML → Install replies 422 with the parse error (AC-13).
- EC-9 The user leaves the wizard mid-way → nothing is written, no installation recorded (AC-17, AC-19).
- EC-10 A run's PR is not imported in the studio → `agent_runs.pr_id` is null; the CI Runs row shows the
  PR number and links to GitHub (AC-27).
- EC-11 The agent is deleted → its installations cascade away; `ci_runs` keep their rows with no
  installation; `agent_runs.agent_id` becomes null (existing FKs); CI Runs shows "deleted agent" (AC-26).
- EC-12 Model price unknown in CI → `cost_usd` null, shown as `—` (AC-26).
- EC-13 Hundreds of historical workflow runs → ingest reads only runs newer than the latest stored one
  per installation, bounded per refresh (NFR-2) (AC-27, AC-28).
- EC-14 Two refreshes at once (two tabs) → still one row per GitHub run (AC-28).
- EC-15 `ci_fail_on` changed after export → CI keeps the exported value until **Update CI config**
  (AC-24).

## Non-functional Requirements
- NFR-1 Security: the generated workflow meets AC-8–AC-11, and the export route rejects an edited one
  that breaks them (AC-13). No route returns or logs a secret value.
- NFR-2 Performance: one refresh makes at most 1 list call per installation plus 1 artifact download
  per new run, and handles at most 50 new runs per installation (the rest on the next refresh). **[P]**
- NFR-3 Security: an artifact ZIP larger than 1 MB, or a `devdigest-result.json` larger than 64 KB, is
  not parsed; the archive is read in memory and never extracted to disk. **[P]**
- NFR-4 Accessibility: the wizard is a labelled dialog with focus kept inside it, reachable and
  closable by keyboard; disabled targets and statuses are announced as text, not colour alone.
- NFR-5 Cost: the studio adds 0 LLM calls. Each reviewed PR push costs one runner review, billed to the
  repository's own OpenRouter key.

## Module Interactions
```mermaid
sequenceDiagram
  participant UI as client: CI tab / Export Wizard / CI Runs
  participant API as server: ci routes
  participant CI as server: ci service (bundle, ingest)
  participant GH as GitHub API (stored token)
  participant GHA as GitHub Actions (target repo)
  participant RUN as agent-runner bundle + reviewer-core
  UI->>API: POST /agents/:id/export-ci (preview, no write)
  API->>CI: build manifest, skills, memory, workflow
  CI-->>UI: CiFile[]
  UI->>API: POST /agents/:id/export-ci (open_pr | files, edited workflow)
  API->>CI: validate workflow (AC-13)
  CI->>GH: commitFiles(devdigest/ci) · openPullRequest / findOpenPr
  CI-->>UI: CiExport (installation, pr_url)
  Note over GHA,RUN: after the PR is merged, on each pull_request
  GHA->>RUN: node runner (OPENROUTER_API_KEY from secrets)
  RUN->>GHA: post review/comment · devdigest-result.json artifact · exit code
  UI->>API: GET /ci/runs (refresh)
  API->>CI: ingest
  CI->>GH: list workflow runs · download artifact
  CI-->>API: ci_runs + agent_runs(source='ci')
  API-->>UI: CiRun[] (+ degraded reason)
```

| Producer → consumer | Channel | Sync / background | On failure |
|---|---|---|---|
| client wizard → server | `POST /agents/:id/export-ci`, `CiExportInput` → `CiExport` (both `@devdigest/shared` copies) | sync | 4xx/5xx with reason on the step (AC-13, AC-21) |
| server ci → GitHub | adapter `commitFiles`, `openPullRequest`, `findOpenPr` (exist) | sync | no installation recorded (AC-21) |
| server ci → GitHub | adapter: list workflow runs, download artifact (**new** adapter methods behind the GitHub port) | sync on refresh (R22) | `degraded` banner, stored runs shown (AC-32) |
| client CI tab / CI Runs → server | `GET` installations / runs for an agent and for the workspace, `CiInstallation`, `CiRun` | sync | error state |
| client CI tab → server agents | existing agent `PATCH` with `ci_fail_on` | sync | existing error handling |
| ci service → DB | `ci_installations`, `ci_runs` (existing), `agent_runs` with `source='ci'`; a GitHub run id to deduplicate (AC-28) | sync | transaction per run |
| target repo → agent-runner | `AgentManifest` YAML + skills, read by the unchanged runner committed as `.devdigest/runner/index.js` (R21, R23) | in GitHub Actions | runner exits 1, no artifact (AC-29) |
| Multi-Agent Review → ingest | none at runtime: a run is attributed to its installation's agent (R25); only the shared files below | — | — |

**Shared files** (touched by other features, merge after Multi-Agent Review):
`client/src/vendor/ui/nav.ts` (CI Runs entry; Multi-Agent Review adds the GLOBAL group too),
`client/src/app/agents/[id]/_components/AgentEditor/constants.ts` and `AgentEditor.tsx` (CI tab),
both `@devdigest/shared/contracts/eval-ci.ts` copies, the client message catalogue, the server
route index, `server/src/db/schema/ci.ts` and a new migration.

## Inputs (Provenance)
| Input | Source | Tag |
|---|---|---|
| Agent name, provider, model, system prompt, strategy, `ci_fail_on` | `agents` row | `[deterministic: DB]` |
| Skill slugs and bodies in link order | `agent_skills` + `skills` | `[reused: M2-skills]` |
| Memory rows for `memory.jsonl` | `memory` table (R24) | `[deterministic: DB]` |
| Imported repositories, default branch | `repos` | `[deterministic: DB]` |
| Triggers, publishing method, edited workflow, install action | wizard | `[deterministic: user input]` |
| Branch, commit, PR URL | GitHub API | `[deterministic: GitHub API]` |
| Workflow runs: id, conclusion, PR number, html URL, timing | GitHub Actions API | `[deterministic: GitHub API]` |
| `devdigest-result.json` (counts, cost, duration, agent) | runner artifact | `[reused: agent-runner (L07)]` |
| The CI review itself | runner → `reviewer-core` in the target repo | `[reused: agent-runner (L07)]` |

Pays for: 0 new LLM calls in the studio; the CI review reuses the runner's pipeline, paid by the
target repository's key.

## Untrusted Inputs
| Source | Enters at | Mitigation |
|---|---|---|
| PR title, body, branch name, labels, comments | target repo's workflow | never in a `${{ }}` inside `run:`; only the numeric PR number is passed (AC-11); the runner wraps PR text with `wrapUntrusted` (unchanged) |
| A same-repo PR that edits the workflow or `.devdigest/**` | GitHub Actions runs the PR's own workflow | `pull_request` only, read-only `contents`, no secret beyond the key (AC-8, AC-9); the runner strips `.devdigest/**` from the reviewed diff (unchanged); repo rules decide who can push |
| `devdigest-result.json` and its ZIP | ingest | size-capped (NFR-3), read in memory, `CiResultArtifact.safeParse` (AC-30); its `agent` never decides attribution (AC-31) |
| GitHub run data (URLs, names) | ingest, CI Runs page | rendered as text; links only if they start with `https://github.com/` |
| Skill and agent names, slugs | bundle paths | slugified to `[a-z0-9-]`, kept inside `.devdigest/` (EC-2) |
| Skill bodies, system prompt, memory rows | committed files | written verbatim as data; the runner treats them as configuration, as locally |
| Hand-edited workflow | export route | YAML-parsed and checked against AC-13 before any GitHub write |

## Design Gaps & UX Proposals
- G-1 The design's workflow uses `devdigest/review-action@v1` and `actions/checkout@v4` with
  `OPENAI_API_KEY`; the spec replaces them with SHA-pinned actions and `OPENROUTER_API_KEY` (R11, R14)
  and the committed runner bundle of R23; the Install text says 6 files, not 5.
- G-2 The design offers `reopened` as a trigger; the brief names only `opened` and `synchronize`.
  Proposal: show `reopened` as an optional third chip, off by default. **[P]**
- G-3 The design's "not set / ready" secret badges cannot be known: the studio cannot read repository
  secrets with a read token. Proposal: show the list without a status. **[P]**
- G-4 The design has no repository picker; the Install text names the active repo. Proposal: AC-3. **[P]**
- G-5 No states are drawn for empty CI tab, install in progress, install error, or GitHub down.
  Proposal: AC-18, AC-21, AC-22, AC-32. **[P]**
- G-6 "Copy files as a zip" — proposal: label it **Download ZIP**. **[P]**
- G-7 The Configure info box names the check to require; show the exact job name (AC-12). **[P]**
- G-8 No design for the CI Runs page; proposal: a table matching the Eval Dashboard's look, columns of
  AC-26. **[P]**

## [NEEDS CLARIFICATION]
None. Q-1…Q-5 were answered on 2026-12-15 with the recommended answers (R21–R25).
