# specs/ — cross-module specifications

Specs for features that touch more than one package (most roadmap milestones do).
A spec that touches a single package goes in `<package>/specs/`.

Each feature has two files side by side. `/spec-creator` writes the **spec** from
[TEMPLATE.md](TEMPLATE.md) (what and why: EARS criteria, provenance, untrusted inputs).
`implementation-planner` writes the **plan** from [TEMPLATE.plan.md](TEMPLATE.plan.md) once the owner
approves the spec: workflow, design, steps, verification and Open findings. `implement-spec` then
carries out the plan. The whole flow is in `.claude/agents/README.md`.

## Naming
`M<n>-<slug>.md` for roadmap milestones (e.g. `M1-cost-badge.md`), `<slug>.md` otherwise. Its
plan is `<same name>.plan.md` in the same folder (e.g. `M1-cost-badge.plan.md`). The Index lists
specs only. SPEC-01 and SPEC-02, and the specs before them, keep their plan inside the spec
(`# Plan` part). Don't split them.
Each spec from `/spec-creator` on has a Spec ID, `SPEC-NN`, numbered across `specs/` and every
`<package>/specs/`; older specs have none.

## Statuses
`draft` → `approved` (the owner approved the Specification; no `[NEEDS CLARIFICATION]` left) →
`in-progress` (the owner said implement) → `done` (nothing blocks), or `dropped`.
`spec-creator` sets `approved` on the owner's word; editing the Specification of an `approved`
spec sets it back to `draft`. `implement-spec` sets the later statuses here and in the Index.
The status lives only in the spec's header and the Index, never in the plan.
A `done` spec found broken goes back to `in-progress` with the problem in the plan's Open
findings. What stays true moves into the relevant README or `docs/`; spec and plan remain as the
historical record.

## Rules
1. Requirements are `R1…Rn`, close to the owner's words. Each one is in a criterion's
   `(covers …)` or has an Out entry with a reason: `- Out: R3 — <reason>`.
2. A spec has one plan file, `<spec>.plan.md`, with at most 8 steps. A bigger feature gets split
   into two specs, each with its own plan.
3. Spec and plan describe the target, not the history. Fixes found in review change code, not the
   steps; a real scope change goes through `/spec-creator` (Specification) and then
   `implementation-planner` (the affected steps, edited in place).
4. Each `Check` runs behaviour (a test, typecheck, `lint:arch`, a script, `curl` on the dev
   server) and passes or fails. Use `grep -F` for literal text. No Check that a later step
   in the same plan will break.
5. Criteria are EARS sentences (`.claude/skills/spec-creator/reference.md`):
   `- AC-1 <EARS sentence> (covers R1, US-1) — Verify: <hint>`, without checkboxes. Its command
   is the criterion's row in the plan's Verification table, written by `implementation-planner`.
   *(manual)* marks one only a person can meet (demo video, PR description); it never blocks a
   review. Specs before SPEC-01 use plain sentences with the command on the line:
   `- AC-1 <result> (covers R1) — <command>`.
6. Open questions go to the owner in at most two batches, each with a recommended answer, and
   stay in `[NEEDS CLARIFICATION]` until answered. An unconfirmed choice is marked **[P]**
   (proposal); approving the spec accepts its **[P]** items, saying implement accepts the
   plan's.
7. Result docs and `INSIGHTS.md` are not steps; `implement-spec` updates them once nothing blocks.
8. Open findings, in the plan, is the to-do list for sending work back:
   `- [ ] F<round>.<n> <kind>: <what is not met> — <location>`. `[x]` is fixed. `[-]` is rejected
   with a written reason, allowed for a finding about the code, never for a missing or unmet
   requirement. Round 0 is for a reopened spec, or a non-blocking finding the owner wants fixed.
   At `done` the section is reset to its `[-]` items, or `None.`
9. After 2 review rounds that still find blocking issues, stop and ask the owner.
10. The plan's `Workflow:` is the owner's choice. `multi-agent` splits the steps into lanes
    (`Lane:`, `After:`) with disjoint Files; lane `main` holds the shared steps and is run by the
    main session.

## Index
| Spec | ID | Status | Packages |
|------|----|--------|----------|
| [agent-flow](agent-flow.md) | — | done | .claude, specs (tooling) |
| [M4-mcp-server](M4-mcp-server.md) | — | done | mcp (new), server (+ both shared copies) |
| [M4-blast-radius](M4-blast-radius.md) | — | done | server, client (+ both shared copies), mcp, e2e |
| [M5-project-context](M5-project-context.md) | SPEC-01 | done | server, reviewer-core, client (+ both shared copies) |
| [M5-pr-brief](M5-pr-brief.md) | SPEC-02 | done | server, client (+ both shared copies) |
| [M6-eval-pipeline](M6-eval-pipeline.md) | SPEC-03 | done | server, client (+ both shared copies) |
| [multi-agent-review](multi-agent-review.md) | SPEC-04 | done | server, client (+ both shared copies) |
| [export-to-ci](export-to-ci.md) | SPEC-04 | done | server, client (+ both shared copies); reuses agent-runner |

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
