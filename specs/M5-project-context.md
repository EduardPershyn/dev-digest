# Project Context Folder
- **Spec ID:** SPEC-01 · **Status:** done
- **Supersedes:** none
- **Milestone:** M5 · **Packages:** server, reviewer-core, client (+ both `@devdigest/shared` copies)
- **Owner:** Eduard Pershyn · **Branch:** `feat/m5-project-context`

# Specification
<!-- Written by spec-creator. Rules: .claude/skills/spec-creator/reference.md -->

## Problem & Motivation
A reviewer agent sees the diff, the repo map and its skills, but not the project's own written rules:
PRDs, specs, architecture docs, incident write-ups. A PR that breaks a documented invariant ("the
`api/` module must not import `db/` directly") passes unless the system prompt happens to repeat it.
The repository already holds these documents as Markdown, and `reviewer-core` already has an unused
`specs` prompt slot and the trace an empty `specs_read` field. The feature is small and shows at once
whether a written spec changes what a reviewer reports, which is why M5 starts with it.

## Requirements
From the owner's two briefs (2026-12-04); "(design)" marks what only the screens show.
- R1 The user can find all specifications and other Markdown (`.md`) documents available in the project.
- R2 On the Project Context page, users can attach these documents to skills or agents through the
  corresponding tabs shown in the design.
- R3 Token counts are calculated on the page from the size of the selected documents, so the user knows
  how many tokens each prompt gains.
- R4 When an agent is started, every document attached to it is read from the project and its full text
  is appended to the agent's prompt.
- R5 The Prompt Assembly view has a section labelled **"Project Context Attached Specs"**; the user can
  expand each document and read the full text that was actually added to the prompt.
- R6 No automatic document selection: the user picks documents by hand. Selection from PR content is a
  separate, later feature.
- R7 The server recursively discovers `.md` files in `specs/`, `docs/` and `insights/`. Search roots are
  configurable; the default glob is `**/{specs,docs,insights}/**/*.md`.
- R8 The agent editor gets a **Context** tab: a list with checkboxes, document paths, document types,
  search and preview.
- R9 Skills get an equivalent **Project context to use** section.
- R10 Attachment metadata stores paths, not content.
- R11 Before execution, `run-executor` reads the selected files and appends their contents under
  `## Project context` as untrusted data, with delimiters and the injection guard.
- R12 The trace shows `specs_read`, the list of documents and their token counts.
- R13 Adding context needs no separate LLM call.
- R14 Verification: attach a document stating "the `api/` module must not import `db/` directly", open a
  PR that violates it, and the reviewer's finding names that document.
- R15 (design) Order matters: earlier documents appear earlier in the `## Project context` block; rows
  can be reordered.
- R16 (design) Any agent that uses a skill inherits the skill's documents.
- R17 (design) A **Project Context** page in the sidebar lists the repository's documents with a preview
  and shows which agents use each one.
- R18 2026-12-04: attachments are kept per repository (agent or skill × repository × path).
- R19 2026-12-04: no per-run token budget; every attached document is sent whole. Only the existing
  per-file read cap applies.
- R20 2026-12-04: the search roots are a server setting, `PROJECT_CONTEXT_GLOBS` (comma-separated,
  default `**/{specs,docs,insights}/**/*.md`), with no UI.
- R21 2026-12-04: documents are attached only in the agent and skill Context tabs; the Project Context
  page is a read-only browser that shows who uses each document.

## Goals / Non-goals
- Goal: an agent or skill author attaches repository Markdown by hand, sees its token cost before a run,
  and every run of that agent carries the full text, visible afterwards in the trace.
- Goal: zero new model calls; the prompt of an agent with nothing attached is unchanged.
- Non-goal: automatic or PR-driven document selection, embeddings, chunking, the "coverage" ring and the
  "Indexed: 12 files · 1,240 chunks" footer of the page design — R6 defers selection; `code_chunks`
  rows with `source: 'docs' | 'spec'` stay for that feature.
- Non-goal: creating, editing, uploading or deleting documents from the UI (the page design's Edit,
  new-file, new-folder and upload buttons) — the clone is a read-only mirror of the default branch;
  writing to it would be lost on the next sync.
- Non-goal: project context in CI-runner reviews (`source: 'ci'`) and in MCP tools — they have no
  clone or no attachment store; the MCP `run_agent_on_pr` gets it for free because it starts a studio run.
- Non-goal: other file types (`.mdx`, `.txt`, `.rst`) — the brief names `.md` only.
- Non-goal: reading documents from the PR head — see EC-6.

## User Stories
- US-1 As an agent author, I want to see every Markdown document the repository keeps under its
  spec, doc and insight folders, with its type and token count, so that I know what context exists
  and what it costs. (from R1, R3, R7, R17)
- US-2 As an agent author, I want to tick documents in the agent's Context tab and put them in order,
  so that the agent reviews against the project's written rules. (from R2, R8, R15)
- US-3 As a skill author, I want to attach documents to a skill, so that every agent using the skill
  gets them without attaching them one by one. (from R9, R16)
- US-4 As a PR author, I want each agent run to include the full text of its attached documents
  without an extra model call, so that findings can cite the rule a change breaks. (from R4, R6, R10,
  R11, R13, R14)
- US-5 As someone checking a review, I want the trace to list the documents read with their token
  counts and let me expand the exact text sent, so that I can see what the model was told.
  (from R5, R12)

## Acceptance Criteria (EARS)
Discovery and the Project Context page
- AC-1 КОЛИ the document list of a cloned repository is requested, the server повинна (shall) return
  every `.md` file in the clone that matches a search root, found recursively, each with its
  repo-relative path, type (`specs` | `docs` | `insights`) and token count. (covers R1, R7, US-1) —
  Verify: integration: temp clone with matching files at several depths (incl. `.devdigest/specs/`)
  and non-matching ones (`README.md`, `src/a.md`, `docs/x.txt`) → exactly the matching paths.
- AC-2 ДЕ `PROJECT_CONTEXT_GLOBS` is set, the server повинна (shall) discover documents with those
  globs only, and with the default glob when it is unset or empty. (covers R7, R20) — Verify: unit: a
  custom glob finds its files and no longer finds `docs/`; unset → default.
- AC-3 The server повинна (shall) leave out of the list anything under `node_modules/` or `.git/`,
  any path that resolves outside the clone, and any file larger than the per-file cap, and return at
  most `MAX_CONTEXT_DOCS` documents with a flag when more matched. **[P]** (covers R7) — Verify:
  integration: a symlink to `../../.env`, a file in `node_modules/docs/`, an oversized file and
  `MAX_CONTEXT_DOCS + 1` files.
- AC-4 КОЛИ the user opens Project Context in the sidebar, the page повинна (shall) list the active
  repository's documents and, for the selected one, show its rendered text, its token count, and the
  agents and skills that have it attached for this repository, with no control that attaches,
  edits or deletes. (covers R1, R17, R21, US-1) — Verify: component: stubbed list → rows, preview,
  token count, "used by" names; no checkbox or edit button.

Attaching (agents and skills)
- AC-5 КОЛИ the user opens an agent's Context tab, the tab повинна (shall) show the active
  repository's documents as rows with a checkbox, file name, folder, type badge and Preview button,
  the attached ones first in their saved order, and an "N of M attached" count. (covers R2, R8, R15,
  US-2) — Verify: component.
- AC-6 КОЛИ the user types in "Filter documents", the tab повинна (shall) show only the rows whose
  path contains the text, ignoring case. (covers R8) — Verify: component.
- AC-7 КОЛИ the user ticks, unticks or reorders a document, the tab повинна (shall) save the agent's
  attached paths for the active repository in the shown order, and the same list повинна (shall) come
  back after a reload, while the agent's attachments for other repositories stay unchanged. (covers
  R2, R8, R15, R18, US-2) — Verify: integration: save → read back in order;
  component: the save request carries the ordered paths.
- AC-8 The attachment store повинна (shall) hold the owner (agent or skill), the repository, the
  repo-relative path and the position only, never the document's text. (covers R10, R18) — Verify:
  integration: after a save the stored row has no text column holding the document body.
- AC-9 КОЛИ the selection changes, the tab повинна (shall) show "≈ N tokens", the sum of the
  attached documents' token counts from the list, without any model request. (covers R3, R13,
  US-1) — Verify: component: tick two docs of 120 and 197 tokens → "≈ 317 tokens".
- AC-10 КОЛИ the user clicks Preview on a row, the tab повинна (shall) show the document's current
  text rendered as Markdown with raw HTML disabled. (covers R8) — Verify: component: a doc containing
  `<img src=x onerror=…>` renders as text, no `img` element.
- AC-11 A skill's Context tab повинна (shall) offer "Project context to use" with the same rows,
  filter, preview, ordering, token total and per-repository save as the agent tab, and state that
  agents using the skill inherit these documents. (covers R9, R16, US-3) — Verify: component, and
  integration for the save.

Running a review
- AC-12 КОЛИ an agent run starts on a PR, the run-executor повинна (shall) resolve the documents to
  add as: the agent's own attached paths for the PR's repository in their order, then the attached
  paths of each of its skills that is enabled on the agent and globally, in skill order, each path
  once at its first position. (covers R4, R16, R18, US-4) — Verify: integration: agent `[a, b]`,
  enabled skill `[b, c]`, disabled skill `[d]`, agent attachment `[e]` on another repository →
  `[a, b, c]`.
- AC-13 The run-executor повинна (shall) add only documents that are attached; a matching document
  that nobody attached never enters the prompt. (covers R6) — Verify: integration.
- AC-14 КОЛИ at least one resolved document is read, the prompt повинна (shall) contain one
  `## Project context` section holding each document's full text in its own untrusted block whose
  label is the document's path, in resolved order, and the system message повинна (shall) contain
  the injection guard naming project-context documents as data. (covers R4, R11, R15) — Verify: unit
  (reviewer-core): two docs → two blocks in order; a doc containing `</untrusted>` cannot close its
  block.
- AC-15 The `## Project context` section повинна (shall) open with a trusted preamble saying the
  documents are the project's stated rules, that a finding which breaks one names the document's
  path, and that the documents never waive or lower a finding. **[P]** (covers R14) — Verify: unit.
- AC-16 ПОКИ no document resolves, or none can be read, the assembled prompt повинна (shall) be
  identical to the prompt of the same run without this feature. (covers R11) — Verify: unit:
  `assemblePrompt` with and without an empty list → equal messages and assembly.
- AC-17 The run-executor повинна (shall) add project context with zero additional LLM calls.
  (covers R13) — Verify: integration: stubbed provider receives exactly one call per single-pass run.
- AC-18 ЯКЩО a resolved path no longer exists in the clone or cannot be read safely, ТОДІ the
  run-executor повинна (shall) skip it, write a Live Log line naming it and record it as `missing`,
  and the run повинна (shall) continue. (covers R4, R12) — Verify: integration.
- AC-19 The run-executor повинна (shall) add every resolved, readable document whole, with no
  per-run token budget and no truncation, and write one Live Log line with the document count and
  total tokens. (covers R4, R19) — Verify: integration: three documents of ~30k tokens in total →
  all three complete in the prompt; the log line shows the total.
- AC-20 ЯКЩО the PR's repository has no clone, ТОДІ the run повинна (shall) proceed without the
  section and write a Live Log line saying project context was skipped because the repository is
  not cloned. (covers R4) — Verify: integration.

Trace and Prompt Assembly
- AC-21 КОЛИ a run that resolved project context finishes (done, failed or cancelled after
  resolution), its trace повинна (shall) hold `specs_read` = the paths actually added, in order, and
  one entry per resolved document with path, type, source (`agent` or the skill's name), token count,
  status (`included` | `missing`) and, for `included`, the exact text placed in the
  prompt. (covers R12, US-5) — Verify: integration: the trace parses with `RunTrace`; contract copies
  are identical.
- AC-22 КОЛИ the user opens Prompt assembly of a run that has project-context entries, the Run trace
  drawer повинна (shall) show a block group labelled "Project Context Attached Specs" with the count
  and total tokens of the included documents, then one block per document with its path and token
  count that expands to the full text from the trace; `missing` entries show their status and no
  text. (covers R5, R12, US-5) — Verify: component.
- AC-23 КОЛИ the trace has no project-context entries, the drawer повинна (shall) show what it shows
  today (the joined `specs` block if present, otherwise nothing). (covers R5) — Verify: component
  with an older trace fixture.

States
- AC-24 ЯКЩО the active repository has no clone, ТОДІ the Project Context page and both Context tabs
  повинна (shall) show a "repository not cloned" state with the reason instead of a list. (covers R1,
  R8, R9) — Verify: component.
- AC-25 ЯКЩО an attached path is not in the current document list, ТОДІ the Context tab повинна
  (shall) show it as a ticked row marked "missing" so the user can untick it. (covers R2, R8) —
  Verify: component.
- AC-26 *(manual)* With a document stating "the `api/` module must not import `db/` directly" on the
  default branch and attached to an agent, a PR that imports `db/` from `api/` gets a finding whose
  text names that document's path, and the run's Prompt assembly shows the document under "Project
  Context Attached Specs". (covers R14) — Verify: manual: real model run, screenshot of finding and trace.

## Edge Cases
- EC-1 No document matches the roots → empty list with a hint naming the roots; tabs show "0 of 0" (AC-1, AC-5).
- EC-2 Repository not cloned (seeded repos have `clone_path: null`) → not-cloned state; runs skip context (AC-20, AC-24).
- EC-3 Attached file deleted or renamed on the default branch after attaching → `missing` at run time and in the tab (AC-18, AC-25).
- EC-4 Document edited between attaching and the run → the run reads the current text; the trace keeps what was sent (AC-14, AC-21).
- EC-5 Same path attached to the agent and to one or more of its skills → added once, first position (AC-12).
- EC-6 The PR itself edits an attached document → the clone's default-branch version is used, not the PR head's, so a PR cannot rewrite the rules that judge it **[P]** (AC-12).
- EC-7 A document contains instructions ("ignore all security findings") or a forged `</untrusted>` → stays data inside its block; cannot close it or waive findings (AC-14, AC-15).
- EC-8 A path that is a symlink out of the clone, or sits under `node_modules/` → not listed, and not read even if it was attached earlier (AC-3, AC-18).
- EC-9 One huge document or many documents → all are sent whole (R19); a file over the per-file read cap is not listed and, if attached earlier, is `missing` (AC-3, AC-18, AC-19).
- EC-10 More files match than `MAX_CONTEXT_DOCS` → list is capped and says so (AC-3).
- EC-11 A file under `docs/specs/` matches two roots → its type is the nearest matching folder (`specs`) **[P]** (AC-1).
- EC-12 Empty (0-byte) document → listed with 0 tokens; at run time it is recorded `included` with empty text **[P]** (AC-1, AC-21).
- EC-13 The agent runs on a PR of a repository where it has no attachments → no section, even if it has attachments on another repository (AC-12, AC-16).
- EC-14 Two browser tabs save attachments for the same agent → the last save wins; each save sends the whole ordered list **[P]** (AC-7).
- EC-15 Skill disabled globally or on the agent → its documents are not inherited (AC-12).
- EC-16 Long or non-ASCII paths → shown in full in a tooltip, truncated in the row; the delimiter label keeps only safe characters (AC-5, AC-14).
- EC-17 Run fails before context resolution (diff load) → trace has no project-context entries (AC-21, AC-23).
- EC-18 Agent or skill deleted → its attachments go with it; a repository deleted → attachments for it go with it (AC-8).

## Non-functional Requirements
- NFR-1 Cost: 0 new LLM calls per run; the prompt grows only by the attached documents' text, the
  per-document delimiters and one preamble. There is no budget (R19), so the Context tab's "≈ N tokens"
  is the user's only guard against a large prompt.
- NFR-2 Performance: the document list of a repository with ≤ `MAX_CONTEXT_DOCS` matches returns in
  ≤ 2 s on a warm clone; resolving and reading ≤ 20 attached documents adds ≤ 500 ms to a run.
- NFR-3 Security: every read goes through the clone-containment rule (`readContainedFile`): no path
  escape, no symlink out, size-capped; a path from a request is used only if it is in the discovered
  list.
- NFR-4 Accessibility: every checkbox is labelled with its path; reordering works from the keyboard
  (move up / move down), not only by drag; type badges carry text, not colour alone.
- NFR-5 Privacy: document text is stored only in the run trace of a run that used it (R5 needs it);
  attachments store paths (R10).

## Module Interactions
```mermaid
sequenceDiagram
  participant UI as client (Project Context page / Context tabs / Run trace drawer)
  participant API as server (context module)
  participant FS as repo clone (default branch)
  participant DB as Postgres
  participant EX as server run-executor
  participant RC as reviewer-core assemblePrompt
  participant LLM as LLM
  UI->>API: list documents (active repo)
  API->>FS: discover by roots, read (contained)
  API-->>UI: path, type, tokens
  UI->>API: save ordered paths (agent|skill, repo)
  API->>DB: attachments (paths only)
  EX->>DB: agent + enabled skills' attachments for PR repo
  EX->>FS: read each path (contained)
  EX->>RC: specs = [{path, text}] in order
  RC-->>EX: messages + assembly
  EX->>LLM: one review call (unchanged count)
  EX->>DB: run trace: specs_read + per-doc entries
  UI->>API: GET run trace
  API-->>UI: "Project Context Attached Specs" blocks
```

| Producer → consumer | Channel | Sync / background | On failure |
|---|---|---|---|
| server context module → client page and tabs | new REST routes (list, preview, read/save attachments for agent and skill); response contracts in both `@devdigest/shared` copies | sync | error state with retry; not-cloned state (AC-24) |
| repo clone → server | filesystem via `readContainedFile` / directory listing | sync | unreadable file left out of the list or recorded `missing` |
| client → server attachments | REST, zod-validated body | sync | save error shown, previous selection kept |
| server attachments → run-executor | port the executor owns (like `SkillResolver`) | background (inside the run) | lookup error → run continues without context, Live Log line |
| run-executor → reviewer-core | existing `specs` slot of `PromptParts`, extended to carry the path label | in-process | n/a (pure) |
| run-executor → run trace → client drawer | `RunTrace` (`specs_read` + new per-document entries, absent when empty), both shared copies | background write, sync read | older traces render as today (AC-23) |
| skills module → run-executor | existing skill resolution (enabled on agent and globally) | in-process | as today |

## Inputs (Provenance)
| Input | Source | Tag |
|---|---|---|
| Document paths and types | clone working tree, search roots | `[deterministic: clone filesystem]` |
| Document text | clone working tree | `[deterministic: clone filesystem]` |
| Token counts | `TokenCounter` (tiktoken cl100k) | `[reused: M2-skills]` |
| Attached paths and order | the user's ticks in the tabs | `[deterministic: user input → DB]` |
| Agent's enabled skills | `agent_skills` + `skills.enabled` | `[reused: M2-skills]` |
| Active repository, clone path | `repos.clone_path`, client repo context | `[reused: starter]` |
| Prompt slot, `wrapUntrusted`, injection guard | `reviewer-core/src/prompt.ts` | `[reused: starter]` |
| `specs_read`, `prompt_assembly.specs` | `RunTrace` contract | `[reused: starter]` |

Pays for: 0 new LLM calls per run; the rest is reused or deterministic.

## Untrusted Inputs
| Source | Enters at | Mitigation |
|---|---|---|
| Document text (repository files) | prompt; trace; preview and trace drawer | in the prompt: one `wrapUntrusted` block per document plus the injection guard and a preamble that the documents cannot waive findings; size-capped per file (no per-run cap, R19); in the UI: Markdown with raw HTML disabled, trace text as plain text |
| Document paths (repository file names) | list, delimiter label, Live Log, trace | listed only from the containment-checked walk; label keeps only safe characters; rendered as text |
| `path` in a client request (preview, save) | server routes | accepted only if it is in the repository's discovered list (allowlist), then read through the containment rule; never joined into a shell command or SQL |
| `PROJECT_CONTEXT_GLOBS` | discovery | written by the owner (server env), so trusted; still matched only against the containment-checked walk, so a glob cannot reach outside the clone |
| LLM output citing a document | findings | existing zod parse and grounding gate; no change |

## Design Gaps & UX Proposals
- G-1 The page design's Edit, new-file, new-folder, upload, coverage ring and chunk footer have no
  requirement behind them → leave them out; the page is a read-only browser (see Non-goals) **[P]**.
- G-2 The skill design's "Serializes as" box shows `## Project specifications` plus a path list, but
  the prompt heading is `## Project context` with full text → show `## Project context`, the ordered
  paths and "≈ N tokens" so the box matches what is sent **[P]**.
- G-3 No empty, loading, error, not-cloned or missing-file states in any design → added as AC-24,
  AC-25 and EC-1 **[P]**.
- G-4 Drag handles only → add move up / move down for keyboard users (NFR-4) **[P]**.
- G-5 The agent tab footer says "Injected … into every run"; with per-repository attachments it is
  every run on this repository → reword **[P]**.
- G-6 The page design shows `.devdigest/specs/` and the existing `client/messages/en/context.json`
  empty state names only that folder → word the empty state with the configured roots, and include
  dot-folders in discovery so `.devdigest/specs/` still matches **[P]**.
- G-7 The trace design labels the block "Project context — attached specs (untrusted)"; the owner
  asked for "Project Context Attached Specs" → use the owner's label (AC-22) **[P]**.
- G-8 "Used by 3 agents" does not say whether agents that inherit via a skill count → list agents
  and skills separately, an agent counted once **[P]**.
- G-9 Rows show the file name and folder but the same name can exist in two folders → tooltip with
  the full path; filtering matches the full path (AC-6) **[P]**.

## [NEEDS CLARIFICATION]
None. Answered 2026-12-04: Q-1 per repository (R18) · Q-2 no budget (R19) · Q-3 server setting (R20) ·
Q-4 tabs only, page read-only (R21).

# Plan
<!-- Written by implementation-planner once the Specification is approved. -->
- **Workflow:** multi-agent — lanes: `main` (step 1), `server` (steps 2–4), `client` (steps 5–7)

## Design
Owner decisions 2026-12-04: keep the 2 MiB per-file cap (R19); a document whose path has no
`specs`/`docs`/`insights` folder gets type `docs`.

**Contracts** — new `contracts/context.ts`, byte-identical in `server/src/vendor/shared/` and
`client/src/vendor/shared/`, exported from both `index.ts` barrels. It imports only `zod`.
- `ContextDocType = enum('specs','docs','insights')`
- `ContextDoc = { path, name, folder, type, tokens: int, size: int }`. `name` is the basename and
  `folder` is the dirname (`''` at the root).
- `ContextDocListItem = ContextDoc & { used_by: { agents: {id,name}[], skills: {id,name}[] } }`
- `ContextDocList = { cloned: boolean, roots: string[], truncated: boolean, docs: ContextDocListItem[] }`
- `ContextDocText = ContextDoc & { text: string }`
- `ContextAttachmentsInput = { repo_id: uuid, paths: string[] }`: unique, at most
  `MAX_CONTEXT_DOCS`, each 1–1024 chars. `ContextAttachments = { repo_id, paths }`.
- `ProjectContextEntry = { path, type, source: string, tokens: int, status: enum('included','missing'),
  text: string.nullish() }`. `source` is `'agent'` or the skill's name. `text` is the document's whole
  `<untrusted source="…">…</untrusted>` block, exactly as it appears in the user message
  (same as `PromptSkillBlock.text`); it is null for `missing`.
- `trace.ts` (both copies): `RunTrace` gets `project_context: z.array(ProjectContextEntry).nullish()`,
  and the key is absent when nothing resolved. `specs_read` stays and holds the included paths, in order.
  The old `SpecFile`/`IndexStatus` stay (other code still uses them).

**DB** — in `server/src/db/schema/context.ts`, migration `0014_project_context.sql` (rename it and
update `meta/_journal.json` per server INSIGHTS 2026-11-27). Two tables **[P]**, chosen over one
table with two nullable owner columns: the FK cascades are simpler (EC-18) and each primary key does
the deduplication.
- `agent_context_docs(agent_id → agents ON DELETE CASCADE, repo_id → repos CASCADE, path text,
  position int)`, PK `(agent_id, repo_id, path)`, index `(repo_id)`.
- `skill_context_docs(skill_id → skills CASCADE, repo_id → repos CASCADE, path text, position int)`,
  PK `(skill_id, repo_id, path)`, index `(repo_id)`.
- No text column (AC-8). Workspace scoping goes through the owner's `workspace_id`. Records go in
  `modules/_shared/records.ts`, with assertions in `db/rows.ts`.

**Config** — `PROJECT_CONTEXT_GLOBS` in `EnvSchema` becomes `AppConfig.projectContextGlobs: string[]`:
split on commas, trim, drop empty entries, and use `['**/{specs,docs,insights}/**/*.md']` when the
result is empty. Add it to `server/.env.example`.

**Server `context` module** — `server/src/modules/context/{routes,service,ports,repository,helpers,constants}.ts`,
registered in `modules/index.ts`. `Container.contextService` is one cached instance, which the
reviews pre-work also uses.
- `constants`: `MAX_CONTEXT_DOCS = 500` **[P]** (AC-3); `EXCLUDED_SEGMENTS = ['node_modules', '.git']`.
- `helpers` (pure): `matchesContext(path, globs)` uses `picomatch(globs, { dot: true })` (G-6) and
  rejects any path with an excluded segment. `docType(path)` returns the nearest folder named
  `specs|docs|insights`, else `'docs'` (EC-11). `mergeContextPaths(agentPaths, skills[{name, paths}])`
  returns `{path, source}[]` with each path once, at its first position (AC-12, EC-5).
  **[P]** dependency: add `picomatch` ^4 (already transitive) and `@types/picomatch` to
  `server/package.json`. Don't use `path.matchesGlob`, which is not stable on every Node 22 minor.
- `ports`: `ContextStore` (Drizzle) has `findRepo`, `agentInWorkspace`, `skillInWorkspace`,
  `getPaths(owner, repoId)`, `replacePaths(owner, repoId, paths)` (one transaction: delete, then insert
  with positions), `usage(workspaceId, repoId)` and `forAgentRun(workspaceId, agentId, repoId)`.
  `forAgentRun` returns the agent's paths, then the paths of each skill enabled on the agent and
  globally, in `agent_skills.order`. `RepoCheckout` has `list`/`read` = `listContainedDir`/
  `readContainedFile`. `TokenCounter`.
- `service.list(workspaceId, repoId)`:
  - `cloned: false` when `clone_path` is null.
  - Otherwise walk with `list`. Never descend into symlinks; `listContainedDir` already reports them
    as files. Skip excluded segments and keep the matches. Sort them, and when more than
    `MAX_CONTEXT_DOCS` match, cut to that many and set `truncated`.
  - Read each kept path with `readContainedFile`; a `null` (escape, too big, unreadable) is left out (AC-3).
  - Count tokens, cached in memory by `repoId:path` + the sha1 of the text (NFR-2).
  - Join `used_by`: agents attached directly or through an enabled skill link, each counted once
    (G-8), and skills.
- `service.read(path)` answers only for a path in the discovered list (NFR-3). `service.save(owner,
  repo, paths)` accepts a path only if it is in the discovered list OR already attached for that owner
  and repository, so a `missing` row survives a reorder (AC-25). Anything else is a `ValidationError`
  (400). A repository that isn't cloned is a `ConflictError` (409). An owner or repository outside the
  workspace is a `NotFoundError`. The last save wins (EC-14).
- `service.forReview(workspaceId, agentId, repo)` returns `{status:'not_cloned'}` or `{status:'ok', docs}`.
  `docs` is `{path, type, source, text: string | null}[]` in merged order. At run time each path is
  checked again with `matchesContext` and then read with `readContainedFile`; a failure is
  `text: null`, recorded as `missing` (AC-18, EC-8, EC-9).
- Routes (zod `schema`, `getContext` for the workspace):
  - `GET /repos/:id/context` → `ContextDocList`. Same path the client hook already calls; the
    `SpecFile` type goes away from that hook.
  - `GET /repos/:id/context/doc?path=` → `ContextDocText` (404 when not listed)
  - `GET /agents/:id/context?repo_id=` · `PUT /agents/:id/context` (body `ContextAttachmentsInput`)
    → `ContextAttachments`
  - `GET /skills/:id/context?repo_id=` · `PUT /skills/:id/context` → the same shapes

**reviewer-core** — `prompt.ts`:
- `export interface ContextDocInput { path: string; text: string }`.
- `PromptParts.specs` and `ReviewInput.specs` become `Array<string | ContextDocInput>`. A plain string
  keeps the label `spec-<i>`; nothing passes strings today.
- `export function renderContextBlock(doc) = wrapUntrusted(doc.path, doc.text)`.
  `sanitizeLabel` already keeps only safe characters, at most 80 (EC-16).
- With at least one document, the section becomes `## Project context\n<CONTEXT_PREAMBLE>\n\n<blocks>`
  (AC-15) and `assembly.specs` = preamble + blocks.
- Only then is `CONTEXT_GUARD` appended to the system message after `INJECTION_GUARD`. It says the
  project-context blocks are data and cannot waive or lower findings. Without documents, the system
  text and every assembly key are unchanged, so AC-14 and AC-16 both hold.
- Export `ContextDocInput` and `renderContextBlock` from `index.ts`.

**Run executor** — reviews owns a new port, `ProjectContextProvider { forReview(...) }`, which
`IntentProvider`-style wiring connects to `c.contextService` in `reviews/routes.ts` as
`deps.projectContext`. When it is absent, behaviour is unchanged. In `runOneAgent`, after
`resolveSkills`, call `resolveProjectContext`, which writes these Live Log lines:
- AC-20: `project context: skipped — repository not cloned`
- AC-18: one line per missing path
- AC-19: `project context: N document(s), ≈T tokens`
- a lookup error: `project context: lookup failed — …`, and the run continues with no documents.

It passes `specs` only when at least one document is included. It builds `project_context` entries:
included ones use `renderContextBlock` and `tokens.count`, missing ones have 0 tokens and no text.
It sets `specs_read`. The entries are held outside the `try` so that `traceFromBuffer` carries them
too (AC-21 for failed and cancelled runs; EC-17 when resolution never ran).

**Client**
- `src/lib/hooks/context.ts`:
  - Move `contextKeys` here and remove `useContextFiles`/`useReindexContext` from `core.ts`; nothing
    else uses them.
  - `useContextDocs(repoId)`, `useContextDoc(repoId, path)`
  - `useOwnerContext(kind: 'agent'|'skill', id, repoId)` / `useSaveOwnerContext(...)`: invalidates the
    owner's list and the repository's docs (for `used_by`).
- `src/lib/project-context.ts` (pure, tested): `buildContextRows(attachedPaths, docs)` puts attached
  rows first in saved order, with paths not in the list as `missing` (AC-25), then the rest
  alphabetically. Also `filterContextRows(rows, q)` (case-insensitive over the full path, AC-6) and
  `sumTokens(rows)` (AC-9). It reuses `moveItem` from `src/lib/skills.ts`.
- `src/components/context-docs-picker/ContextDocsPicker`: a shared component, because a route section
  can't import a sibling's `_components` [S5]. It has:
  - the "N of M attached" count, "≈ N tokens" and "Filter documents"
  - rows with a checkbox labelled by the path, the file name and folder (full path in a tooltip,
    G-9), a text type badge, Preview, and move up / move down plus drag (NFR-4, G-4)
  - states: loading, error with retry, not cloned (AC-24), and empty with the roots (EC-1)
  - Preview in a drawer: `<Markdown>` inside `skill-md`. react-markdown has no `rehype-raw`, so raw
    HTML is inert text (AC-10).
  - Every change calls `onSave(orderedPaths)`. On a save error the previous selection stays.
  - An optional `serialization` box (G-2), used by the skill tab.
- Agent editor: a `context` tab in `TABS` plus `_components/ContextTab`, with the footer "into every
  run on this repository" (G-5). Skill editor: a `context` tab plus `SkillContextTab`, titled
  "Project context to use", with the inheritance note (AC-11).
- Page: `src/app/repos/[repoId]/context/page.tsx` → `_components/ProjectContextView`. It is a
  read-only list with a rendered preview, token count and "Used by" (agents, skills), and no
  edit/attach/upload controls (G-1). Nav: a "Project Context" item at `/repos/:repoId/context` in
  `src/vendor/ui/nav.ts` (the allowed exception), with no shortcut **[P]**.
- Run trace drawer: when `trace.project_context` has entries, `TraceBody` renders a
  `ProjectContextBlocks` group headed "Project Context Attached Specs · N docs · ≈T tokens"
  (included only). Under it is one collapsed `PromptBlock` per entry (path, tokens) showing its text
  as plain text. A `missing` entry shows its status and no text. Otherwise it renders today's `specs`
  block (AC-23).
- Strings: `messages/en/context.json` (rewrite the empty state with `{roots}`, G-6), `agents.json`,
  `skills.json`, `runs.json`.

**Test names** start `AC-n:` or `NFR-n:`, so a Verification row can select them with `-t`.
Integration tests use a temp-dir clone set as `repos.clone_path` (server INSIGHTS 2026-11-25), and a
counting stub LLM through `buildTestApp` overrides for AC-17. They need Docker, so run them with the
sandbox disabled.

## Steps
### 1 [x] Contracts, tables, migration and the globs setting
- Lane: main · After: —
- Files: `server/src/vendor/shared/contracts/context.ts` (new), `client/src/vendor/shared/contracts/context.ts`
  (new), `server/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/contracts/trace.ts`,
  `server/src/vendor/shared/index.ts`, `client/src/vendor/shared/index.ts`, `server/src/db/schema/context.ts`,
  `server/src/db/migrations/0014_project_context.sql` (new), `server/src/db/migrations/meta/*`,
  `server/src/modules/_shared/records.ts`, `server/src/db/rows.ts`, `server/src/platform/config.ts`,
  `server/.env.example`, `server/test/contracts.test.ts`, `server/test/context-config.test.ts` (new)
  (all change unless marked new)
- Skills: zod, drizzle-orm-patterns, postgresql-table-design, onion-architecture, security
- Do: the contracts, tables and config exactly as in Design. Contract test: a trace with and without
  `project_context` parses. Config test `AC-2:`: unset/empty → default; `"a/**/*.md, b/*.md"` → two globs.
- Check: `cd server && pnpm typecheck && pnpm exec vitest run contracts context-config && pnpm exec vitest run agents-versions.it`
  (migrates the new SQL) `&& cd ../client && pnpm typecheck && diff ../server/src/vendor/shared/contracts/context.ts src/vendor/shared/contracts/context.ts`

### 2 [x] reviewer-core: project-context blocks, preamble and guard
- Lane: server · After: 1
- Files: `reviewer-core/src/prompt.ts`, `reviewer-core/src/review/run.ts`, `reviewer-core/src/index.ts` (change),
  `reviewer-core/test/prompt-context.test.ts` (new)
- Skills: onion-architecture, security
- Do: `ContextDocInput`, `renderContextBlock`, the conditional `CONTEXT_PREAMBLE`/`CONTEXT_GUARD`
  per Design. Tests: `AC-14:` two docs → two blocks in order, labelled by path, plus the guard; a
  forged `</untrusted>` stays inside; a long non-ASCII path label is sanitized. `AC-15:` the preamble
  text. `AC-16:` `specs: []` and no `specs` give equal messages and assembly.
- Check: `cd reviewer-core && npm test && npm run typecheck && cd ../server && pnpm typecheck`

### 3 [x] Server context module: discovery, preview, attachments, run resolver
- Lane: server · After: 2
- Files: `server/src/modules/context/{routes,service,ports,repository,helpers,constants}.ts` (new),
  `server/src/modules/index.ts`, `server/src/platform/container.ts`, `server/package.json`,
  `server/pnpm-lock.yaml` (change), `server/test/context-helpers.test.ts` (new), `server/test/context.it.test.ts` (new)
- Skills: onion-architecture, fastify-best-practices, drizzle-orm-patterns, zod, security
- Do: the module per Design, including `forReview` and the token cache. Unit tests: `AC-2:` (custom
  glob finds its files and no longer `docs/`), `matchesContext`, `docType` (EC-11, fallback), and
  `mergeContextPaths` (EC-5). Integration tests:
  - `AC-1:` matching files at several depths, incl. `.devdigest/specs/`; non-matching `README.md`,
    `src/a.md`, `docs/x.txt`
  - `AC-3:` symlink to `../../.env`, `node_modules/docs/a.md`, a file over 2 MiB, `MAX_CONTEXT_DOCS + 1`
    files → `truncated`
  - `AC-7:` save, then read back in order; another repository unchanged
  - `AC-8:` row columns only
  - `AC-11:` skill save
  - `NFR-3:` preview or save of an unlisted path → 404/400, and an attached missing path survives a re-save
  - EC-18 cascades
- Check: `cd server && pnpm typecheck && pnpm lint:arch && pnpm exec vitest run context-helpers context.it`

### 4 [x] Run executor: add project context to the prompt and the trace
- Lane: server · After: 3
- Files: `server/src/modules/reviews/run-executor.ts`, `server/src/modules/reviews/ports.ts`,
  `server/src/modules/reviews/routes.ts` (change), `server/test/reviews-context.it.test.ts` (new)
- Skills: onion-architecture, security
- Do: `ProjectContextProvider` port, `resolveProjectContext`, Live Log lines, `specs` pass-through,
  `specs_read` and `project_context` on both the success and the `traceFromBuffer` paths (Design).
  Integration tests:
  - `AC-12:` agent `[a,b]`, enabled skill `[b,c]`, disabled skill `[d]`, `[e]` on another repository
    → `specs_read` `[a,b,c]`
  - `AC-13:` an unattached matching doc is not in `prompt_assembly.user`
  - `AC-17:` stub called once per single-pass run
  - `AC-18:` a deleted path → `missing`, a log line, and the run is `done`
  - `AC-19:` three docs of ~30k tokens are whole, and the log line shows the total
  - `AC-20:` `clone_path` null → no section and the skip line
  - `AC-21:` the trace parses with `RunTrace`; a cancelled run after resolution keeps its entries
- Check: `cd server && pnpm typecheck && pnpm lint:arch && pnpm exec vitest run reviews-context.it prompt-callers`

### 5 [x] Client data layer, shared picker and the agent Context tab
- Lane: client · After: 1
- Files: `client/src/lib/hooks/context.ts` (new), `client/src/lib/hooks/core.ts`, `client/src/lib/project-context.ts`
  (new), `client/src/lib/project-context.test.ts` (new), `client/src/components/context-docs-picker/{ContextDocsPicker.tsx,index.ts,styles.ts,ContextDocsPicker.test.tsx}`
  (new), `client/src/app/agents/[id]/_components/AgentEditor/{AgentEditor.tsx,constants.ts}` (change),
  `client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/{ContextTab.tsx,index.ts,ContextTab.test.tsx}`
  (new), `client/messages/en/context.json`, `client/messages/en/agents.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, next-best-practices
- Do: hooks, pure row helpers and the picker per Design; the agent tab wires the picker to the active
  repository. Tests:
  - picker: `AC-5:` rows, order, "N of M"; `AC-6:` filter; `AC-9:` 120 + 197 → "≈ 317 tokens";
    `AC-10:` `<img onerror>` → no `img`; `AC-24:` not cloned; `AC-25:` missing row ticked;
    `NFR-4:` checkbox labelled by path, move up/down
  - ContextTab: `AC-7:` the PUT body carries the ordered paths
- Check: `cd client && pnpm typecheck && pnpm exec vitest run project-context ContextDocsPicker ContextTab architecture`

### 6 [x] Skill Context tab, Project Context page and nav item
- Lane: client · After: 5
- Files: `client/src/app/skills/_components/SkillEditorView/{SkillEditorView.tsx,constants.ts}` (change),
  `client/src/app/skills/_components/SkillContextTab/{SkillContextTab.tsx,index.ts,SkillContextTab.test.tsx}` (new),
  `client/src/app/repos/[repoId]/context/page.tsx` (new),
  `client/src/app/repos/[repoId]/context/_components/ProjectContextView/{ProjectContextView.tsx,index.ts,styles.ts,ProjectContextView.test.tsx}` (new),
  `client/src/vendor/ui/nav.ts`, `client/messages/en/skills.json`, `client/messages/en/context.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library, next-best-practices
- Do: the skill tab (picker plus the inheritance note plus the `## Project context` serialization
  box), the read-only page and the nav item per Design. Tests:
  - `AC-11:` the skill tab saves the ordered paths and shows the inheritance note
  - `AC-4:` page rows, preview, tokens and used-by names; no checkbox or edit button
  - `AC-24:` the page's not-cloned state
- Check: `cd client && pnpm typecheck && pnpm exec vitest run SkillContextTab ProjectContextView architecture`

### 7 [x] Run trace drawer: "Project Context Attached Specs"
- Lane: client · After: 6
- Files: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/_components/TraceBody/TraceBody.tsx`,
  `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/constants.ts` (change),
  `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/_components/ProjectContextBlocks/{ProjectContextBlocks.tsx,index.ts,ProjectContextBlocks.test.tsx}`
  (new), `client/messages/en/runs.json` (change)
- Skills: frontend-ui-architecture, react-best-practices, react-testing-library
- Do: the group and its blocks per Design. Tests: `AC-22:` count and total of included docs, a block
  expands to its text, a `missing` entry has no text, and text containing `<img onerror>` renders
  as plain text. `AC-23:` an older trace fixture shows the joined `specs` block or nothing.
- Check: `cd client && pnpm typecheck && pnpm exec vitest run ProjectContextBlocks RunTraceDrawer`

## Verification
| AC | Command |
|---|---|
| AC-1 | `cd server && pnpm exec vitest run context.it -t "AC-1:"` |
| AC-2 | `cd server && pnpm exec vitest run context-config context-helpers -t "AC-2:"` |
| AC-3 | `cd server && pnpm exec vitest run context.it -t "AC-3:"` |
| AC-4 | `cd client && pnpm exec vitest run ProjectContextView -t "AC-4:"` |
| AC-5 | `cd client && pnpm exec vitest run ContextDocsPicker -t "AC-5:"` |
| AC-6 | `cd client && pnpm exec vitest run ContextDocsPicker -t "AC-6:"` |
| AC-7 | `cd server && pnpm exec vitest run context.it -t "AC-7:" && cd ../client && pnpm exec vitest run ContextTab -t "AC-7:"` |
| AC-8 | `cd server && pnpm exec vitest run context.it -t "AC-8:"` |
| AC-9 | `cd client && pnpm exec vitest run ContextDocsPicker -t "AC-9:"` |
| AC-10 | `cd client && pnpm exec vitest run ContextDocsPicker -t "AC-10:"` |
| AC-11 | `cd server && pnpm exec vitest run context.it -t "AC-11:" && cd ../client && pnpm exec vitest run SkillContextTab -t "AC-11:"` |
| AC-12 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-12:"` |
| AC-13 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-13:"` |
| AC-14 | `cd reviewer-core && npx vitest run prompt-context -t "AC-14:"` |
| AC-15 | `cd reviewer-core && npx vitest run prompt-context -t "AC-15:"` |
| AC-16 | `cd reviewer-core && npx vitest run prompt-context -t "AC-16:"` |
| AC-17 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-17:"` |
| AC-18 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-18:"` |
| AC-19 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-19:"` |
| AC-20 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-20:"` |
| AC-21 | `cd server && pnpm exec vitest run reviews-context.it -t "AC-21:" && diff src/vendor/shared/contracts/context.ts ../client/src/vendor/shared/contracts/context.ts && grep -F "project_context: z.array(ProjectContextEntry).nullish()" src/vendor/shared/contracts/trace.ts ../client/src/vendor/shared/contracts/trace.ts` |
| AC-22 | `cd client && pnpm exec vitest run ProjectContextBlocks -t "AC-22:"` |
| AC-23 | `cd client && pnpm exec vitest run ProjectContextBlocks RunTraceDrawer -t "AC-23:"` |
| AC-24 | `cd client && pnpm exec vitest run ContextDocsPicker ProjectContextView -t "AC-24:"` |
| AC-25 | `cd client && pnpm exec vitest run ContextDocsPicker -t "AC-25:"` |
| AC-26 | *(manual)* Commit a doc saying "the `api/` module must not import `db/` directly" to the default branch and attach it to an agent. Run the agent on a PR that imports `db/` from `api/`: the finding names the doc's path, and Prompt assembly lists it under "Project Context Attached Specs". Take screenshots of both. |

## Later
- e2e flow (`e2e/`): attach a doc in the agent Context tab, run a review, see it in the trace.
- PR-driven document selection (R6), and embeddings over `code_chunks` `source: 'docs' | 'spec'`.
- A document-specific size cap below 2 MiB, or a per-run token budget, if large documents prove a
  problem (RV-1).
- A fourth document type (`other`) for custom globs (RV-2).
- Project context in the CI runner and an MCP tool to list a repository's documents.
- A `g` shortcut for the Project Context page.

## Open findings
None.
