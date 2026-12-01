# Agent flow: skills per stage, read-only reviewer
- **Status:** in-progress
- **Milestone:** — (tooling) · **Packages:** .claude, specs, root docs
- **Owner:** Eduard Pershyn · **Branch:** `chore/agent-flow-skills` (step 6: `feat/m4-mcp-server`)

Written in the format it introduces. Pattern: `trading_assistant/v2/.claude` after its ADR-0008
(2026-12-01). Today's setup here copies the version before that.

## Requirements
- R1 The agent flow follows the pattern, adapted to this project.
- R2 Outdated agents and rules are removed.
- R3 Requirements live in each spec; each one has a criterion or an Out reason. `plan-spec` and the
  `reviewer` check this; no script (owner, 2026-12-01).
- R4 The reviewer is read-only and judges everything since the merge-base. This replaces the
  "uncommitted only" rule (owner, 2026-12-01).
- R5 Git writes wait for the owner: a `CLAUDE.md` rule plus `permissions.ask`, no hook
  (owner, 2026-12-01).
- R6 No skills are copied from the pattern's stack-neutral set (owner, 2026-12-01).
- R7 Old specs and their plan files stay untouched (owner, 2026-11-30).
- R8 `implement-spec` may add, edit or delete single `INSIGHTS.md` entries on its own (owner,
  2026-11-30, then said of the implementer). Pruning still needs approval.
- R9 Smaller version: short skills, no `check-spec.mjs`, no `check.sh` (owner, 2026-12-01).
- R10 The M4 spec is rewritten in the new format (owner, 2026-12-01).

## Scope
- In: R1–R10.
- Out: ADRs and `check-adrs.py`, the git hook, `dev.sh` background runs, the pattern's Python
  skills, deleting merged local branches, changes to `/pr-self-review` beyond `routing.json`.

## Design

### Flow
| # | Step | Done by | Ends with |
|---|---|---|---|
| 1 | Plan | `plan-spec`, session A | a `draft` spec with every R mapped, listed in the index |
| — | Gate 1 | owner says implement | this accepts the spec and its **[P]** items |
| 2 | Implement | `implement-spec`, new session B | every step `[x]` |
| 3 | Checks | `implement-spec`, commands in the module `CLAUDE.md` and `TESTING.md` | all pass |
| 4 | Review | `reviewer`, fresh context | nothing blocks; at most 2 rounds |
| 5 | Result docs, insights, `done` | `implement-spec` | the report |
| — | Gate 2 | owner: optional `/pr-self-review`, commit, merge | — |

Statuses: `draft` → `in-progress` → `done`, or `dropped`. A `done` spec found broken goes back to
`in-progress` with the problem in Open findings.

### Who writes what
| Part | Writes |
|---|---|
| `plan-spec` | the spec, its index row |
| `implement-spec` | code, tests, spec status, step markers, Open findings, result docs, `INSIGHTS.md` |
| `reviewer` (`sonnet`; `opus` for a milestone's last spec) | nothing |

### Spec format
Sections: Requirements, Scope, Design, Steps, Acceptance criteria, Open questions, Later, Open
findings. Requirements are `R1…Rn`, close to the owner's words. A criterion is
`- AC-1 <result> (covers R1, R2) — <command>`, with no checkbox; `*(manual)*` marks one only a
person can meet. An Out entry is `- Out: R3 — <reason>`.

### Skills
Targets, not hard limits: a rule that prevents a real mistake stays.

`plan-spec` (about 25 lines):
- saves the brief as R items; reads the code, `INSIGHTS.md` and the skills `routing.json` maps
- asks all questions in one batch, each with a recommended answer
- checks before stopping: every R is mapped, every step has a `Check` that can fail, steps are
  minimal and follow the repo's rules, at most 8 steps
- never puts repo code or names in web queries; writes no code; stops after the spec

`implement-spec` (about 35 lines):
- runs in a session that didn't write the spec; start, resume and `done` handling
- test first; `[x]` only after the `Check` passes; `[!]` after 3 failed attempts
- no weakened tests; no dependency, route, contract or table the spec doesn't name; a spec problem
  goes to the owner
- review loop of at most 2 blocking rounds; findings saved in Open findings; may reject a code
  finding with `[-]` and a reason, never a missing or unmet requirement
- finish: result docs, insights, `done`, report

Both link to `specs/TEMPLATE.md`, `specs/README.md`, `docs/README.md`, `TESTING.md` and the module
`CLAUDE.md` files instead of repeating them.

## Steps
### 1 [x] Add the spec template and the two skills
- Files: `specs/TEMPLATE.md`, `.claude/skills/{plan-spec,implement-spec}/SKILL.md` (new),
  `.claude/skills/pr-self-review/routing.json` (change)
- Skills: none
- Do: adapt the pattern's two skills as in Design. Add both to `routing.json` as `review: false`.
- Check: `test -s specs/TEMPLATE.md && node --test .claude/skills/pr-self-review/scripts/gate.test.mjs && python3 -c "import sys,yaml;[yaml.safe_load(open(f).read().split('---')[1]) for f in sys.argv[1:]]" .claude/skills/*/SKILL.md`

### 2 [x] Make the reviewer read-only and remove the other agents
- Files: `.claude/agents/reviewer.md` (change), `.claude/agents/{implementer,researcher}.md` (remove)
- Skills: none
- Do: `tools: Read, Grep, Glob, Bash, Skill`. Change = `git diff $(git merge-base HEAD <base>)`,
  default `main`, plus untracked files. Add: one met / not met row per R (an
  unmapped R is blocking), kinds `requirement`, `correctness` and `rule`, Open findings. Remove: the
  Docs step, ticking, "uncommitted only". Keep: onion, client layering, shared copies, migration,
  self-skip checks.
- Check: `test "$(ls .claude/agents)" = "$(printf 'README.md\nreviewer.md')" && ! grep -E '^tools:.*(Write|Edit)' .claude/agents/reviewer.md`

### 3 [x] Guard git writes
- Files: `.claude/settings.json`, `CLAUDE.md` (change)
- Skills: none
- Do: `permissions.ask` for commit, push, merge, rebase, reset, restore, `checkout --`, stash,
  clean, tag, cherry-pick, revert, `branch -d/-D`, including forms with `git -C` / `-c`. Branch
  creation and `git add` stay free. `CLAUDE.md`: never commit, merge or push until the owner asks
  in the current message; subagents run read-only git.
- Check: `jq -e '.permissions.ask | length > 1' .claude/settings.json && [ "$(wc -l < CLAUDE.md)" -le 45 ]`

### 4 [x] Update the flow docs
- Files: `.claude/agents/README.md`, `.claude/skills/README.md`, `.claude/skills/engineering-insights/SKILL.md`,
  `specs/README.md`, `CLAUDE.md`, `INSIGHTS.md` (change)
- Skills: engineering-insights
- Do: agents README: flow, who writes what, reopen, milestone end (prune insights), why it changed
  (without naming the removed agents).
  specs README: new rules and statuses, template link, old specs under "Old specs (history)",
  no rule for continuing them. Skills README: "Load when" column; notes that `security` assumes
  Express / MongoDB / JWT and `react-testing-library` assumes user-event and MSW, neither installed.
  Insights skill: R8. `INSIGHTS.md`: edit the 2026-11-29 agents entry. Freeze rule (Later) in the
  agents README.
- Check: `! grep -rnE '\b(implementer|researcher)\b|accepted' CLAUDE.md specs/README.md .claude/agents .claude/skills/README.md && git diff --quiet main -- specs/M1-cost-badge.md specs/M2-*.md specs/M3-* specs/pr-*.md specs/plans`

### 5 [x] Try the reviewer in a new session
- Files: none
- Skills: none
- Do: agents load at session start, so run this in a fresh session: `reviewer` on this spec, then
  compare `git status --porcelain` before and after. Confirm that a `git commit` prompts. Fix
  blocking findings; at most 2 rounds.
- Check: `git status --porcelain` is identical before and after the run

### 6 [ ] Convert the M4 spec (after the owner merges steps 1–5)
- Files: `specs/M4-mcp-server.md`, `specs/README.md` (change), on `feat/m4-mcp-server`
- Skills: plan-spec
- Do: with the owner's approval, merge `main` into the branch (expect a conflict in the specs
  index). Run `plan-spec` on the spec with the brief below. Keep the design, decisions and steps
  1–5 unless a gap below changes them. Details: M4 conversion.
- Check: `for n in $(seq 17); do grep -oE "covers R[^)]*|^- Out: R[^—]*" specs/M4-mcp-server.md | grep -qw "R$n" || { echo "R$n unmapped"; exit 1; }; done`

## M4 conversion
The brief exists only in chat and in two screenshots outside the repo. It is recorded here so
the conversion doesn't depend on them.

### Requirements for M4
- R1 A local TypeScript MCP server over `stdio`.
- R2 `list_agents` returns the review agents configured in DevDigest, with valid ids.
- R3 `run_agent_on_pr(repo, pr, agent)` starts a run, waits, and returns the result once it is
  complete. It is the only tool that writes.
- R4 `get_findings` returns a concise, structured verdict for a run that is already completed.
- R5 `get_conventions` returns the repository conventions from L02.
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
- R16 "Review PR #3 … using the Security Reviewer agent … any critical findings?" is answered
  with actual DevDigest findings, never invented ones.
- R17 Low context cost when a new chat starts.

### What changes in the spec
| Now | After |
|---|---|
| No Requirements section | R1–R17 |
| AC-1…AC-8 with checkboxes, linked to nothing | no checkboxes, each `(covers R…)` |
| Scope / Non-goals as prose | In / Out entries, R9 as a criterion or Out with a reason |
| Step 7 "Update insights" | removed; `implement-spec` does it at the end |
| Step 6: "The main session edits `CLAUDE.md`" | a normal file of the step |
| Step 6 without tooling | adds `mcp` to `PACKAGES` in `.claude/skills/pr-self-review/scripts/lib/checks.mjs` |
| No Later or Open findings sections | added |

### Gaps and conflicts to settle during conversion
- R4, R16: the brief's sequence is `list_agents` → `run_agent_on_pr` → `get_findings`. The owner
  decided that `run_agent_on_pr` returns complete findings and `get_findings` reads past runs only. The
  decision stands; AC-8 already follows it.
- R12: no criterion proves the 20-finding cap, `omitted` or the compact fields.
- R15: AC-6 covers workspace scope only. Nothing proves that the read-only tools make only
  read requests to the API.
- R17: only the manual AC-8 covers it. **[P]** Add a test with a size limit on the tool list.

## Acceptance criteria
- AC-1 The flow has `plan-spec`, `implement-spec` and one agent, `reviewer` (covers R1, R2) —
  `ls .claude/agents .claude/skills`
- AC-2 No live flow doc names a removed agent or the `accepted` status (covers R2) — step 4 Check
- AC-3 The template has Requirements and `(covers …)`; `plan-spec` maps every R and the reviewer
  treats an unmapped R as blocking (covers R3) — read the three files
- AC-4 The reviewer has no Write or Edit, uses the merge-base, and leaves `git status` unchanged
  (covers R4) — step 2 and step 5 Checks
- AC-5 `git commit` and `git push` prompt; `git switch -c` and `git add` don't (covers R5) —
  *(manual)* in the step 5 session
- AC-6 The only new skills are `plan-spec` and `implement-spec` (covers R6) —
  `git diff --name-status main -- .claude/skills`
- AC-7 Old specs and plan files have no diff (covers R7) — step 4 Check
- AC-8 `implement-spec` and `engineering-insights` agree on insight edits and pruning (covers R8) —
  read both
- AC-9 Neither skill repeats what it can link to, and no `check-spec` or `check.sh` exists
  (covers R9) — `wc -l .claude/skills/{plan-spec,implement-spec}/SKILL.md`; read both
- AC-10 The M4 spec holds R1–R17, each mapped, and each gap above is settled (covers R10) —
  step 6 Check; read the spec

## Open questions
None.

## Later
- The flow is frozen until M4 is done; after that, change it only for a problem M4 showed.
- `check-spec` (mapping only), if a spec reaches review with an unmapped requirement.
- `check.sh`, if checks get forgotten.
- Plant defects in a copy and compare the reviewer on `sonnet` and `opus` (the pattern hasn't run
  its version of this test). M4 is the first real run of this flow.
- `dev.sh` background runs, once the pattern has them.

## Open findings
None.
