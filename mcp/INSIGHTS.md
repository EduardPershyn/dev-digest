# Insights — mcp

Findings specific to `mcp/`.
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

- **2026-12-01** — `@modelcontextprotocol/server` 2.4.0 copies `structuredContent` to a text block
  only for arrays, primitives and `null`; for an object `content` stays as the handler returned it.
  Don't rely on an SDK text mirror. Ref: `appendTextFallbackForNonObject` in the SDK's `dist`
- **2026-12-01** — zod errors of tool arguments reach the model as the `isError` text, so pass a
  message (`z.string('Give the repository as owner/name.')`) instead of the default "expected string,
  received undefined". Ref: `mcp/src/tools/get-conventions.ts`

## Recurring Errors & Fixes

_None yet._

## Open Questions

_None yet._
