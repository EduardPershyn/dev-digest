# Insights — e2e

Findings specific to `e2e/`.
Cross-module lessons go in `../INSIGHTS.md`.

Written by the `engineering-insights` skill (`../.claude/skills/engineering-insights/`).
Entries are at most 5 lines; edit or delete them when they go stale, and prune per the
skill's `PRUNE.md`. No session notes. Entry format:

```
- **YYYY-MM-DD** — <specific fact and what to do>. Why: <cause>. Ref: `path:line`
```

## What Works

_None yet._

## What Doesn't Work

_None yet._

## Codebase Patterns

_None yet._

## Tool & Library Notes

- **2026-11-25** — `agent-browser wait --text X` polls `document.body.innerText.includes(X)`:
  case-sensitive, and `innerText` applies CSS, so text under `textTransform: "uppercase"`
  (section labels, `SectionLabel`, `SeverityBadge`) never matches its i18n string. `08-skills`
  timed out on `wait --text "Attached to"` (rendered "ATTACHED TO"). Wait for text that is not
  transformed. Ref: vercel-labs/agent-browser `cli/src/native/actions.rs` (~L9855)
- **2026-11-25** — `agent-browser find text X click` only considers **leaf** elements
  (`children.length === 0`) whose `textContent` includes X, so it cannot click a link or
  button that also holds an icon (`<a><svg/>Name</a>`): it fails with no match. Use
  `find role link|button click --name X` (accessibility tree; icons add nothing to the name).
  Ref: `e2e/specs/08-skills.flow.json`, agent-browser `handle_semantic_locator`
- **2026-11-25** — agent-browser clicks at screen coordinates and doesn't wait for the element
  to stop moving, so a click inside the kit `Drawer` (200 ms slide-in) right after it appears
  misses while printing `✓ Done`. Add `["wait", "500"]` before clicking inside a drawer, then
  assert with `wait --url`. Ref: `e2e/specs/08-skills.flow.json`, `client/src/vendor/ui/kit/Drawer.tsx:37`
- **2026-11-27** — `find role button hover --name X` asserts a button exists without clicking it
  (useful when a click would make a model call). Passed in CI e2e run `46195034115`
  (2026-11-28). Ref: `e2e/specs/10-intent.flow.json`
- **2026-12-01** — `agent-browser find text X click` does not wait for X: put `["wait", "--text",
  "X"]` before it (flow 02 does). Flows 04/05/10/11 don't, and failed on it in a local `e2e.sh` run
  whose API had a real GitHub token (it calls GitHub for `acme/payments-api`, so the list is slow).
  The same flows passed from a copy of the tree without `.env*`. Seen again 2026-12-04 and
  2026-12-05 (05 and 10 failed twice; 13/13 from a copy without `.env*`). Ref: `e2e/specs/02-*.flow.json`
- **2026-12-05** — `agent-browser wait <css selector>` asserts an element by attribute, e.g.
  `["wait", "[data-focus-file=\"src/config.ts\"]"]`. Use it when the state has no text of its own
  (an outline, a focused card). Passed in `./scripts/e2e.sh`. Ref: `e2e/specs/13-pr-brief.flow.json`

## Recurring Errors & Fixes

- **2026-12-04** — `./scripts/e2e.sh` ends `sh: 1: tsx: not found` (exit 127), or every flow fails
  `spawn agent-browser ENOENT`: the script installs neither. Run `cd e2e && npm ci` and the
  one-time `npm i -g agent-browser && agent-browser install`, then rerun. Ref: `scripts/e2e.sh`

## Open Questions

_None yet._
