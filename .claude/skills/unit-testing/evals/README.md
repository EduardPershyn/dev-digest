# unit-testing evals

Four cases, each a small fixture function in `files/src/` (no hint comments) and a prompt asking
for its unit tests:

| Case | Function | Prompt states the rules? |
|---|---|---|
| `pr-age-uses-clock` | `formatAge`, `isStale` (read `Date.now()`) | no |
| `summarize-findings-with-llm` | `summarizeFindings` (calls an `LLMProvider`) | no |
| `diff-report-from-github` | `buildDiffReport` (calls `fetch`, `randomUUID`, `new Date()`) | no |
| `is-review-stale` | `isReviewStale` (reads `Date.now()`) | no (the owner's case: four checks) |

Every check is code, in the case's `checks.mjs`:

```sh
node .claude/skills/unit-testing/evals/lib/grade.mjs <case> <run-dir>   # reads <run-dir>/outputs/, writes <run-dir>/grading.json
node .claude/skills/unit-testing/evals/lib/sync-graders.mjs             # after editing a checks.mjs
```

`grade.mjs` runs the produced test file with reviewer-core's Vitest against the pristine fixture,
with a probe that records after every test whether fake timers or a replaced `fetch` were left
behind, then once per mutant (a deliberate bug in the fixture): a mutant must make a test fail.

`graders/*.md` are generated from `checks.mjs` for `claude plugin eval`, which can only judge them
with an LLM. Locally, `grade.mjs` is the source of truth.
