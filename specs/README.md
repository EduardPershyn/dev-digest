# specs/ — cross-module specifications

Specs for features that touch more than one package (most roadmap milestones do).
A spec that touches a single package goes in `<package>/specs/`.

## Naming
`M<n>-<slug>.md` for roadmap milestones (e.g. `M1-cost-badge.md`), `<slug>.md` otherwise.

## Status legend
`draft` → `accepted` (set by the user) → `in-progress` (set when work starts) → `done` (set by
the main session when the review passes, here and in the Index), or `dropped`. What stays true
moves into the relevant README or `docs/`: the `reviewer` does that after a review with no
blocking findings. The spec remains as the historical record.

## Rules
Who does each step: `.claude/agents/README.md`.
1. The plan is the spec's `## Steps` section. There are no separate plan files
   (older `plans/` folders are history).
2. At most 8 steps. A bigger feature gets split into two specs.
3. The spec describes the target, not the history. Fixes found in review change code, not the
   spec; a real scope change edits the affected steps in place.
4. Every step except "Update insights" has a `Check`. Each `Check` runs behaviour (a test, typecheck, `lint:arch`, a script, `curl` on the dev
   server) and passes or fails. Use `grep -F` for literal text. No Check that a later step
   in the same spec will break.
5. Open questions go to the user in one batch before `accepted`. An unconfirmed choice
   stays marked **[P]** (proposal).
6. The last step updates the nearest `INSIGHTS.md`. Result docs are not a step; the
   `reviewer` updates them, and also ticks criteria that docs meet. Mark a criterion only a
   person can meet (demo video, PR description) *(manual)*: it never blocks a review.
7. After 2 review rounds that still find blocking issues, stop and ask the user.
8. Acceptance-criteria boxes are ticked only by the `reviewer`, for criteria it verified as
   met. A Files entry left unchanged is fine when its criteria are met.

Specs written before 2026-11-29 (M1–M3, `pr-list-findings`, `pr-self-review`) used an older
agent flow: separate `plans/` files and agents that no longer exist (planner, test-writer,
plan-verifier, architecture-reviewer, doc-writer). They are marked as old and may disagree
with these rules; don't rewrite them to match. To continue an unfinished one, add a
`## Steps` section for the open work only. A criterion that names a removed agent counts
as *(manual)*.

## Index
| Spec | Status | Packages |
|------|--------|----------|
| [M1-cost-badge](M1-cost-badge.md) | done | server, client |
| [pr-list-findings](pr-list-findings.md) | done | server, client |
| [pr-self-review](pr-self-review.md) | done | .claude (tooling) |
| [M2-skills](M2-skills.md) | in-progress | server, client, reviewer-core, e2e |
| [M2-conventions](M2-conventions.md) | in-progress | server, client, docs |
| [M3-intent-layer](M3-intent-layer.md) | draft | server, reviewer-core, client, e2e |
| [M3-smart-diff](M3-smart-diff.md) | in-progress | server, client |
| [M4-mcp-server](M4-mcp-server.md) | draft | mcp (new), server (+ shared) |

## Template
```markdown
# <Title>
- **Status:** draft
- **Milestone:** M<n> · **Packages:** server, client, …
- **Owner:** <name> · **Branch:** `<branch>`

## Problem
## Scope / Non-goals
## Design (contracts, routes, DB tables, UI)
## Acceptance criteria
- [ ] AC-1 <observable result> — `<command>` | <what to inspect>
## Steps
### 1 [ ] <imperative title>
- Files: `<path>` (new | change)
- Skills: <names; `.claude/skills/pr-self-review/routing.json` maps paths to skills>
- Do: <1–3 lines: names, signatures, data shapes>
- Check: `<command, with the package dir>`

### n [ ] Update insights
- Do: the nearest `INSIGHTS.md` (`engineering-insights` skill).
## Open questions
- <question for the user; mark (blocking) if acceptance depends on it>
```
