# Reviewer output — specs/M5-pr-brief.md (SPEC-02)

Reports of the `reviewer` agent, verbatim, in the order they ran. The outcome of each finding
follows the report.

---

## Round 1 — the feature (2026-12-05)

# Review: specs/M5-pr-brief.md (SPEC-02)
Base: `main` (`9f7b868efc72cda5e9a83302a4118a7d3a73ae0f`) · Files: 25 modified plus 24 untracked

## Findings
| # | Kind | Severity | Location | Evidence |
|---|---|---|---|---|
| 1 | scope | blocking (strict rule; fixed by recording the files in the spec's `Files`) | `client/.../BlastRadius/BlastRadius.test.tsx`, `client/.../DiffTab/styles.ts` | Neither is in any step's `Files`. The test renders `OverviewTab`, which now needs `onOpenFile` and the `brief` messages. `styles.ts` holds the AC-26 notice style (`s.notInDiff`). Both are needed by the change, so the code is not wrong. |
| 2 | scope | non-blocking | `client/.../PrDetailView/helpers.ts` (new) | Not in `Files`. The owner chose it, as you stated. `prPageUrl`, `openFileParams` and `parseFocusLine` are pure and correct. They are only exercised through `OverviewTab.test.tsx`, which imports them from `../PrDetailView/helpers`. There is no `helpers.test.ts` next to the file. |
| 3 | test gap | non-blocking | `PrDetailView.tsx` | No test covers the wiring `onOpenFile → setParams → router.replace`, or `focusFile` and `focusLine` reaching `DiffTab`. The AC-7 tests cover the pieces on each side, and the e2e flow 13 covers the whole path. The Plan's test "OverviewTab with a mocked router → `router.replace` URL" is therefore replaced by a check of the helper's output. |
| 4 | requirement | non-blocking | `PrBriefSection.tsx:105-117`, `PrBriefSection.test.tsx:147-` | AC-2 says to "disable both buttons" while generating. When there is no brief, Generate is removed and replaced by the skeleton, not disabled. The test asserts the button is absent (`queryByRole … not.toBeInTheDocument`). Refresh is disabled correctly when a brief exists. Users cannot double-submit either way. |

No correctness, rule or layering defects found in the server module or the client wiring.

## Requirements
| R | Met | Evidence |
|---|---|---|
| R1 | yes | AC-1 test: GET `null` → Generate button, no Risk areas or Review focus. |
| R2 | yes | `BriefBody` renders summary, `IntentCard`, `BlastRadius`, Risk areas, Review focus. The AC-3 test checks the order. |
| R3 | yes | `intentFact` and `blastFact` plus the `factNotices` notice. `brief.it` AC-12 passes. |
| R4 | yes | `RiskAreas` shows a severity icon coloured by `SEVERITY_META`, a text label and the first file ref (AC-5 test). |
| R5 | yes | `ReviewFocus` renders items in stored order as `file:line — reason`, with a count. |
| R6 | yes | `openFileParams` gives `tab=diff&file&line`. `FileCard` forces open, sets `data-focus-file`, scrolls to the `[data-focus-line]` line else the card, and highlights add/ctx lines. DiffTab AC-7 tests (smart and original order) pass. |
| R7 | yes | GET renders the stored brief with no POST (AC-18). Refresh posts. |
| R8 | yes | `service.ts:154` makes one `completeStructured` call with `BriefModelOutput`, `PrBriefOutput` and the model from `resolveFeatureModel(…, 'risk_brief')`. `brief.it` AC-9 passes, including the override model. The `pr brief` log line has `model_calls: 1` (AC-22). |
| R9 | yes | `hunkInfo` reads only `@@` lines. The unit test for AC-10 finds no marker line in the messages. `fitToBudget` enforces 8,000 tokens. |
| R10 | yes | `groundOutput` matches paths exactly against PR files and Blast callers. Tests cover `src/invented.ts`, `../src/config.ts` and `SRC/config.ts` being dropped, and callers kept only while blast is used or partial. |
| R11 | yes | `PrBrief` holds `head_sha`, and `pr_brief` is upserted. GET makes no model call (AC-17 integration test). |
| R12, R20 | yes | `stale = head_sha !== pull.headSha`. The client shows a badge and keeps the old brief. No automatic POST (AC-19). |
| R13 | yes | `diff` of the two `brief.ts` copies is identical. The contracts test passes. |
| R14 | yes | `GET` and `POST /pulls/:id/brief` in `brief/routes.ts`, registered in `modules/index.ts`. |
| R15 (P3) | yes | VerdictBanner (AC-23), expand explanation (AC-24), risk ref click (AC-25), AC-26 notice, skeleton, labels from `brief.json`. All tests pass. |
| R16 | manual | AC-27 and AC-28 are process items. Nothing to check in the working tree. |
| R17 | out | The spec's Out entry gives the reason (no `workflow-retro` skill). |
| R18 | yes | `mergeDocPaths` plus `enabledAgentIds` ordered by `created_at, id`. The `brief.it` AC-10 case `a, b` read and `c` not read passes. |
| R19 | yes | `fitToBudget` shortens in the order documents, description, files, callers, and never the intent. The AC-11 unit tests pass (≤ 8,000, order, intent block unchanged). |
| R21 | manual | A PR description matter. |

## Criteria, steps and open findings
| Item | Met | Evidence |
|---|---|---|
| Steps 1-7 | yes | All code, tests and the e2e flow files exist. The checks I ran passed (see Commands). I did not rerun `./scripts/e2e.sh`. |
| AC-1 to AC-8 | yes | Client tests are named `AC-n:` in `PrBriefSection`, `OverviewTab`, `DiffTab` and `FileCard`, and all pass. AC-2 has the nuance in finding 4. |
| AC-9 to AC-12, AC-15 to AC-17, AC-21, AC-22 | yes | `brief.it` has 12 tests, all passing on Testcontainers. This includes 429 on the 11th POST, a 404 for another workspace, and a corrupt row giving `brief: null`. |
| AC-13, AC-14 | yes | `brief-helpers` tests pass. The AC-14 expected values `[10,8,8,8,51,23,1]` agree with the hunk fixtures. |
| AC-18, AC-19, AC-23 to AC-26 | yes | Client tests pass. |
| AC-20 | yes | The contracts test passes and the `diff` of the two copies is identical. |
| AC-27, AC-28 | manual | Never blocking. |
| Open findings | yes | The spec says "None". |

## Unverified
- `./scripts/e2e.sh` flow 13 (13/13 reported). I did not rerun it. The flow file matches the Design: it waits for each text before clicking, never clicks Refresh, and waits for `[data-focus-file="src/config.ts"]`.
- Whether the real `risk_brief` model keeps to the allowed paths and lines. Only the stub LLM was tested. Grounding drops or snaps any violation, so correctness does not depend on it.
- If the budget is still exceeded after callers are dropped (an oversized intent or system prompt), `fitToBudget` returns the input anyway. The intent is capped by its contract, and no test covers the case. Speculative, so not a finding.

Commands:
- `diff server/src/vendor/shared/contracts/brief.ts client/src/vendor/shared/contracts/brief.ts` (repo root) → 0, identical
- `pnpm lint:arch` (server) → 0, no dependency violations (222 modules)
- `pnpm exec vitest run brief-helpers contracts` (server) → 0, 41 passed
- `pnpm exec vitest run brief.it blast.it` (server, sandbox disabled) → 0, 18 passed (none skipped)
- `pnpm exec vitest run PrBriefSection OverviewTab DiffTab FileCard BlastRadius architecture` (client) → 0, 73 passed

Insights for the main session: none

### Outcome
- Finding 1 (blocking, plus finding 2's file) → recorded as F1.1. The owner accepted the three
  files as they are, so it is `[-]` in the spec's Open findings.
- Finding 2 → not changed. The URL helper is tested in `OverviewTab.test.tsx`.
- Finding 3 → not changed. e2e flow 13 covers the whole path.
- Finding 4 → fixed. Generate stays visible and disabled while generating, and the AC-2 test
  asserts `toBeDisabled()`.

---

## Round-0 fix F0.1 — readable facts notice (2026-12-05)

# Review: specs/M5-pr-brief.md, Open finding F0.1 (round-0 fix)
Base: `main`, not re-resolved; this review covers only the F0.1 files · Files: 10 (the PrBriefSection folder, `brief.json`, server `helpers.ts` and `brief-helpers.test.ts`)

## Findings
| # | Kind | Severity | Location | Evidence |
|---|---|---|---|---|
| 1 | correctness | non-blocking | `server/src/modules/brief/helpers.ts:391-400` (`docsCutDetail`) | With one attached document that is left out whole, the detail reads "left out all 1 documents". `docsCutDetail(1,0,null)` takes the `kept===0` branch with no singular form. The new test covers totals of 2 and 3 only (`brief-helpers.test.ts:188-197`). The wording is wrong, but nothing breaks. |
| 2 | test gap | non-blocking | `PrBriefSection.test.tsx:193-236` | Only `intent.none`, `blast.index_partial`, `specs.missing` and one unknown code are asserted. The other 11 codes are never rendered, so a typo in one `notice.reason.*` key would pass. This is because the key is built from the code, `notice.reason.${source}.${reason}`. I checked all 13 keys by hand against `REASON_CODES` and they match. |

No blocking findings.

## Requirements
| R | Met | Evidence |
|---|---|---|
| R3 (via AC-4: name each such source with its reason) | yes | Each notice sentence starts with the source name: "Intent: …", "Blast radius: …", "Attached specs: …". The reason is stated in words. An unknown code falls back to "Blast radius: unavailable (new_code)." Test `AC-4` asserts the exact `<li>` list and that neither "(none)" nor "index_partial" appears. |

## Criteria, steps and open findings
| Item | Met | Evidence |
|---|---|---|
| F0.1 raw codes replaced | yes | `PrBriefSection.tsx` renders `notice.reason.<source>.<code>` through `factNotices.messageKey`. |
| F0.1 `shortened[].detail` shown | yes | `PrBriefSection.tsx:172-178` renders "{source}: {detail}." per cut. The test asserts "Attached documents: specs/M2-conventions.md cut to 25,443 of 31,532 characters." |
| `REASON_CODES` covers every server reason | yes | Intent (`intentFact`, `service.ts:118`): none, failed, error, all in the list. Blast (`blastFact`, `helpers.ts:164-170`): error, plus `res.reason` from the 5-value `BlastDegradedReason` enum (flag_off, index_failed, index_partial, repo_too_large, no_data), with a `null` reason mapped to no_data. All 6 are in the list. Specs (`BriefService.specs`, `service.ts:236-267`): not_cloned, none, missing, error, all in the list. |
| AC-4 still holds | yes | See R3 above. The spec's example (intent `none` plus blast `index_partial`) is covered by the same test. |
| `brief.json` keys | yes | Every `notice.*` key is used: `title`, `reason.*` (all 13), `unknownReason`, `noReason`, `shortened`, `shortenedItem`, `dropped`, `source.*`, `status.*`, `shortenedSource.{documents,description,files,callers}`. The last matches the `BriefShortenedSource` enum. No code references the removed `item` or `itemNoReason`. Nothing is missing. |
| "Reclassify on the Agent runs tab" wording | yes | The "Agent runs" tab (`key: "findings"`, `PrDetailHeader.tsx:117`) hosts `IntentCard`, which has the Reclassify button (`prReview.json:161`). |
| Contract change | n/a | `shared/contracts/brief.ts` is identical in server and client (`diff` is clean). |

## Unverified
- ICU plural in `specs.missing` is only tested for count 1. The "# documents" branch is not rendered in any test. It is low risk because the syntax matches the existing `dropped` key.

Commands: `pnpm exec vitest run src/app/repos` (client) → exit 0, 22 files / 135 tests pass. `diff` of the server and client `brief.ts` contracts → identical. I did not rerun server typecheck, lint:arch, unit or `brief.it`, which you reported green.
Insights for the main session: none

### Outcome
- Finding 1 → fixed. One document left out whole now reads "left out the attached document",
  and the `docsCutDetail` test covers it.
- Finding 2 → fixed. A new AC-4 test checks that every code in `REASON_CODES` has a sentence in
  `brief.json`, and that every sentence has a code.
- After the review, the intent sentences were corrected. The PR intent card on Overview, just
  below the notice, holds the Classify / Reclassify button, so the sentences now point there
  rather than to the Agent runs tab.
- F0.1 was closed and the spec set back to `done`.
