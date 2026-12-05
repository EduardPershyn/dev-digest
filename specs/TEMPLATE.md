# <Feature>
- **Spec ID:** SPEC-NN · **Status:** draft
- **Supersedes:** <link to the older spec and section, if this replaces a decision> | none
- **Milestone:** M<n> · **Packages:** server, client, …
- **Owner:** <name> · **Branch:** `<branch>`
- **Plan:** [<slug>.plan.md](<slug>.plan.md) (written by implementation-planner once the Specification is approved)

# Specification
<!-- Written by spec-creator. Rules: .claude/skills/spec-creator/reference.md -->

## Problem & Motivation
<who has the problem, what it costs them, why now>

## Requirements
- R1 <what is asked, close to the owner's words>

## Goals / Non-goals
- Goal: <outcome>
- Non-goal: <what we are NOT doing> — <why>
- Out: R2 — <reason> (one entry per requirement left out)

## User Stories
- US-1 As a <role>, I want <capability>, so that <value>. (from R1)

## Acceptance Criteria (EARS)
- AC-1 КОЛИ <trigger>, the <system> повинна (shall) <response>. (covers R1, US-1) — Verify: <unit | integration | e2e | manual>: <what is observed>

## Edge Cases
- EC-1 <situation> → <expected behaviour> (AC-n | [NEEDS CLARIFICATION: …])

## Non-functional Requirements
- NFR-1 <Performance | Security | Accessibility | Cost>: <measurable requirement>

## Module Interactions
<Mermaid sequence diagram>

| Producer → consumer | Channel | Sync / background | On failure |
|---|---|---|---|

## Inputs (Provenance)
| Input | Source | Tag |
|---|---|---|
| <input> | <where it comes from> | `[reused: M4-blast-radius]` · `[deterministic: repo-intel]` · `[new: 1 LLM call]` |

Pays for: <N> new LLM call(s) per <unit>; the rest is reused or deterministic.

## Untrusted Inputs
| Source | Enters at | Mitigation |
|---|---|---|

## Design Gaps & UX Proposals
- G-1 <gap or improvement> — <why> **[P]**

## [NEEDS CLARIFICATION]
- Q-1 (blocking) <question> — Recommended: <answer>, because <why>
