# Insights — reviewer-core

Findings specific to `reviewer-core/`.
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

- **2026-11-27** — `assemblePrompt` adds `assembly.intent_block` only when the intent section
  is rendered (the key is absent, not `null`), so a review without intent yields an assembly
  `toEqual` to the pre-M3 one; `test/prompt-intent.test.ts` pins this. Keep new optional
  trace keys absent-when-empty the same way. Ref: `reviewer-core/src/prompt.ts` (`intent_block`)
- **2026-11-27** — `wrapUntrusted` still escapes a closer to the legacy `<\/untrusted>` form,
  because a server test asserts it. Change both together. Ref: `reviewer-core/src/prompt.ts:39`,
  `server/test/prompt-callers.test.ts:67`

## Tool & Library Notes

- **2026-12-01** — `OpenRouterProvider`'s 90 s `timeout` does not bound a review: openai SDK 4.104
  `fetchWithTimeout` clears its timer once the response headers arrive (seen: one request open > 9 min,
  run done after 14.4 min). A real limit needs a deadline around the whole call; aborting stops
  OpenRouter's billing only for `stream: true`, which we don't send. Ref: `reviewer-core/src/llm/openrouter.ts:54`

## Recurring Errors & Fixes

_None yet._

## Open Questions

_None yet._
