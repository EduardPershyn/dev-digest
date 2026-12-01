# specs/ — cross-module specifications

Specs for features that touch more than one package (most roadmap milestones do).
A spec that touches a single package goes in `<package>/specs/`.

Template: [TEMPLATE.md](TEMPLATE.md). `plan-spec` writes a spec, `implement-spec` carries it out;
the whole flow is in `.claude/agents/README.md`.

## Naming
`M<n>-<slug>.md` for roadmap milestones (e.g. `M1-cost-badge.md`), `<slug>.md` otherwise.

## Statuses
`draft` → `in-progress` (the owner said implement) → `done` (nothing blocks), or `dropped`.
`implement-spec` sets the status here and in the Index. A `done` spec found broken goes back to
`in-progress` with the problem in Open findings. What stays true moves into the relevant README or
`docs/`; the spec remains as the historical record.

## Rules
1. Requirements are `R1…Rn`, close to the owner's words. Each one is in a criterion's
   `(covers …)` or has an Out entry with a reason: `- Out: R3 — <reason>`.
2. The plan is the spec's Steps section: at most 8 steps, no separate plan files. A bigger
   feature gets split into two specs.
3. The spec describes the target, not the history. Fixes found in review change code, not the
   steps; a real scope change goes through `plan-spec` and edits the affected steps in place.
4. Each `Check` runs behaviour (a test, typecheck, `lint:arch`, a script, `curl` on the dev
   server) and passes or fails. Use `grep -F` for literal text. No Check that a later step
   in the same spec will break.
5. Criteria are `- AC-1 <result> (covers R1, R2) — <command>`, without checkboxes. *(manual)* marks
   one only a person can meet (demo video, PR description); it never blocks a review.
6. Open questions go to the owner in one batch before work starts. An unconfirmed choice is
   marked **[P]** (proposal); saying implement accepts it.
7. Result docs and `INSIGHTS.md` are not steps; `implement-spec` updates them once nothing blocks.
8. Open findings is the to-do list for sending work back:
   `- [ ] F<round>.<n> <kind>: <what is not met> — <location>`. `[x]` is fixed. `[-]` is rejected
   with a written reason, allowed for a finding about the code, never for a missing or unmet
   requirement. Round 0 is for a reopened spec, or a non-blocking finding the owner wants fixed.
   At `done` the section is reset to its `[-]` items, or `None.`
9. After 2 review rounds that still find blocking issues, stop and ask the owner.

## Index
| Spec | Status | Packages |
|------|--------|----------|
| [agent-flow](agent-flow.md) | done | .claude, specs (tooling) |
| [M4-mcp-server](M4-mcp-server.md) | done | mcp (new), server (+ both shared copies) |
| [M4-blast-radius](M4-blast-radius.md) | draft | server, client (+ both shared copies), mcp, e2e |

## Old specs (history)
Written before 2026-12-01, in older formats with `plans/` folders and agents that no longer exist.
They may disagree with the rules above; don't rewrite them.

| Spec | Status | Packages |
|------|--------|----------|
| [M1-cost-badge](M1-cost-badge.md) | done | server, client |
| [pr-list-findings](pr-list-findings.md) | done | server, client |
| [pr-self-review](pr-self-review.md) | done | .claude (tooling) |
| [M2-skills](M2-skills.md) | in-progress | server, client, reviewer-core, e2e |
| [M2-conventions](M2-conventions.md) | in-progress | server, client, docs |
| [M3-intent-layer](M3-intent-layer.md) | draft | server, reviewer-core, client, e2e |
| [M3-smart-diff](M3-smart-diff.md) | in-progress | server, client |
