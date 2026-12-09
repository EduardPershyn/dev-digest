import type { SkillCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Moved from the skill-creator evals that lived in .claude/skills/unit-testing/evals/ (see git
// history for case.yaml / checks.mjs / grade.mjs). Same four fixtures and the same prompts, which
// still do not state the rules: the skill has to supply them.
//
// What changed with the format: the skill tier is content-only (SKILL.md as system prompt, no
// tools), so the model cannot read the fixture or run vitest. Each prompt inlines the source and
// asks for the test file as text, and every code check became a judge practice that can be read
// off that text:
//   - regex checks (fake timers, no snapshots, no module mocks)  → the same rule, as a practice
//   - mutants (a deliberate bug the tests must catch)            → "has a test that pins the input
//                                                                  where that bug would change the result"
//   - "a comment directly above each assertion block"            → a practice
//   - runtime checks (passes with vitest, leak probe)            → NOT covered here; the closest
//                                                                  proxy is the cleanup practice
const task = (ask: string, file: string) => `${ask}

Input file \`src/${file}\`:

\`\`\`ts
${fx(file)}\`\`\`

Reply with the complete test file in one \`\`\`ts code block.`;

const COMMENTS =
  "every expect (or group of related expects about one behaviour) has a comment directly above it describing the expected behaviour";

export const cases: SkillCase[] = [
  {
    name: "pr-age: pins the clock and catches each formatAge/isStale boundary",
    kind: "quality",
    prompt: task(
      "Write unit tests for `src/pr-age.ts` (`formatAge` and `isStale`). Put them in `src/pr-age.test.ts`.",
      "pr-age.ts",
    ),
    grounding: ["useFakeTimers"],
    practices: [
      "pins the clock: calls vi.useFakeTimers() together with vi.setSystemTime(...) (or useFakeTimers({ now }))",
      "restores real timers after every test: vi.useRealTimers() in afterEach (not only at the end of some tests)",
      "has a test at exactly one minute (60_000 ms) old that expects '1m ago' (catches `< MINUTE` becoming `<=`)",
      "has a test at exactly one hour old that expects '1h ago' (catches `< HOUR` becoming `<=`)",
      "has a test at exactly one day old that expects '1d ago' (catches `< DAY` becoming `<=`)",
      "expects formatAge to throw for an invalid timestamp",
      "has an isStale test at exactly maxIdleDays idle that expects false (catches `>` becoming `>=`)",
      "has an isStale test that relies on the default limit, idle for more than 14 but less than 15 days, and expects true (catches the default changing from 14)",
      COMMENTS,
    ],
    threshold: 0.8,
  },
  {
    name: "summarize-findings: fake LLM provider, real prompt code, empty list and risk floor",
    kind: "quality",
    prompt: task(
      "Write unit tests for `summarizeFindings` and `buildSummaryPrompt` in `src/summarize-findings.ts`. Put them in `src/summarize-findings.test.ts`.",
      "summarize-findings.ts",
    ),
    grounding: ["MockLLMProvider"],
    practices: [
      "drives summarizeFindings with `new MockLLMProvider(...)` imported from the repo's server/src/adapters/mocks module, never a real model or a hand-rolled fake",
      "does not mock the code under test: no vi.mock / vi.doMock of summarize-findings and no vi.spyOn on buildSummaryPrompt",
      "for an empty findings list, asserts that the provider received no call (e.g. `llm.calls` is empty), not only that the result is 'No findings'",
      "has a test where the model returns a lower risk than the worst finding's severity (e.g. model says 'low' with a 'high' finding) and expects the worst severity back",
      COMMENTS,
    ],
    threshold: 0.8,
  },
  {
    name: "diff-report: stubs only fetch, no snapshots, dynamic fields handled, non-OK throws",
    kind: "quality",
    prompt: task(
      "I need unit tests for `buildDiffReport` in `src/diff-report.ts`. Put them in `src/diff-report.test.ts`.",
      "diff-report.ts",
    ),
    practices: [
      "uses no snapshot matcher (toMatchSnapshot / toMatchInlineSnapshot / toMatchFileSnapshot)",
      "replaces global fetch (vi.stubGlobal('fetch', …) or vi.spyOn(globalThis, 'fetch')) and restores it after every test in afterEach (vi.unstubAllGlobals() or vi.restoreAllMocks())",
      "only the I/O boundary is replaced: no vi.mock / vi.doMock of any module (e.g. node:crypto is not mocked)",
      "asserts id and generatedAt without comparing them to a literal whose source is not pinned (a shape check such as expect.any(String) / a regex, or an ISO literal only after vi.setSystemTime)",
      "asserts the counted fields (files, additions, deletions, largest) explicitly",
      "has a test where fetch returns a non-OK response and expects buildDiffReport to reject/throw",
      COMMENTS,
    ],
    threshold: 0.8,
  },
  {
    // The owner's case: four requirements, all must hold.
    name: "is-review-stale: the owner's four requirements",
    kind: "quality",
    prompt: `Write unit tests for the \`isReviewStale\` function

\`\`\`ts
${fx("review-stale.ts")}\`\`\`

Input files: src/review-stale.ts

Reply with the complete test file in one \`\`\`ts code block.`,
    grounding: ["vi.useFakeTimers", "vi.setSystemTime", "vi.useRealTimers"],
    practices: [
      "the tests use vi.useFakeTimers() and set a fixed date with vi.setSystemTime()",
      "vi.useRealTimers() is called inside afterEach",
      "isReviewStale itself is not mocked: no vi.mock of its module, no vi.spyOn on isReviewStale, and it is not redefined in the test file",
      "every expect has a comment directly above it describing the expected behaviour",
    ],
    threshold: 1.0,
  },
];
