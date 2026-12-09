# Plan: <Feature>
<!-- Written by implementation-planner once the Specification is approved. Template for <slug>.plan.md,
     next to <slug>.md. Status stays in the spec's header and the index. -->
- **Spec:** [<slug>.md](<slug>.md) · SPEC-NN
- **Workflow:** single-agent | multi-agent — lanes: `main` (steps 1–2), `<lane>` (steps …)

## Design
<contracts, routes, DB tables, UI; mark an unconfirmed choice **[P]**>

## Steps
### 1 [ ] <imperative title>
- Lane: main · After: — (multi-agent only)
- Files: `<path>` (new | change | remove)
- Skills: <names; `.claude/skills/pr-self-review/routing.json` maps paths to skills>
- Do: <1–3 lines: names, signatures, data shapes>
- Check: `<command, with the package dir>`

## Verification
| AC | Command |
|---|---|
| AC-1 | `<command, with the package dir>` |
| AC-2 | *(manual)* <what the owner checks> |

## Later
- <deferred extra>

## Open findings
None.
