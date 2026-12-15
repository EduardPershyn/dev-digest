# Insights — client

Findings specific to `client/`.
Cross-module lessons go in `../INSIGHTS.md`.

Written by the `engineering-insights` skill (`../.claude/skills/engineering-insights/`).
Entries are at most 5 lines; edit or delete them when they go stale, and prune per the
skill's `PRUNE.md`. No session notes. Entry format:

```
- **YYYY-MM-DD** — <specific fact and what to do>. Why: <cause>. Ref: `path:line`
```

## What Works

- **2026-11-27** — The shared diff-viewer's findings can be tested without
  the DiffTab: render `FileCard` directly with a stub `DiffFindingApi.Card` (it is a slot
  prop, not an import) and only the `shell` messages namespace. Ref:
  `client/src/components/diff-viewer/FileCard/FileCard.test.tsx`

## What Doesn't Work

_None yet._

## Codebase Patterns

- **2026-11-19** — Component tests pass `NextIntlClientProvider` ONLY the namespaces they
  import (e.g. `messages={{ prReview: messages }}`). A shared component calling
  `useTranslations("<other ns>")` (like `RunCostBadge` → `common`) needs that namespace added
  to every consumer test too. Why: there is no global i18n test wrapper; messages are imported
  per test file. Ref: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunHistory/RunHistory.test.tsx`
- **2026-11-20** — Anything floating over the PR list (popover, menu) must be portalled to
  `document.body` with `position: fixed`: the table card is `overflow: hidden` and clips it.
  Portal clicks still bubble to `PRRow`'s `onClick` (React tree, not DOM); `stopPropagation`
  if unwanted. Ref: `client/src/app/repos/[repoId]/pulls/_components/FindingsCell/FindingsCell.tsx`
- **2026-11-20** — Use `@/components/findings-preview` `<FindingsPreview>` for a findings hover
  preview (it owns portal, hover grace, focus/Escape); callers pass all wording. PR list counts
  OPEN findings of each agent's latest review; a Timeline row counts ALL of that run's findings
  incl. dismissed, on purpose. Ref: `client/src/components/findings-preview/FindingsPreview.tsx`
- **2026-11-23** — `src/test/architecture.test.ts` exempts imports of `messages/en/*.json`
  (outside `src/`, so `@/` can't reach them) from S14. When adding a rule, prove it fires with a
  throwaway import that really resolves inside `src/`: `../../../lib/api` from `app/settings/`
  resolves to `client/lib/` and passes silently. Ref: `client/src/test/architecture.test.ts`
- **2026-11-24** — The `Markdown` primitive renders headings and lists unstyled (no size, no
  bullets/numbers): Tailwind preflight resets them and `vendor/ui` adds nothing back. For
  document-like Markdown (skill bodies) wrap it in `className="skill-md"`; the rules live in
  `client/src/app/globals.css`. Other surfaces were left compact on purpose.
  Ref: `client/src/app/skills/_components/SkillPreviewTab/SkillPreviewTab.tsx`
- **2026-11-24** — Native form-control theming lives in `src/app/globals.css`, not the kit:
  `color-scheme` per `[data-theme]` (without it Chrome draws an open `<select>` white on white
  in dark mode) and focus borders via `div:has(> input:focus)` with `!important`, because the
  kit's inputs draw the border on a wrapper div inline. Ref: `client/src/app/globals.css`
- **2026-11-27** — `position: sticky` inside the PR detail tabs needs `top: 144`, not 0:
  `PrDetailHeader` is itself sticky at `top: 0` and 144 px tall at 1400 px width, so a `top: 0`
  element pins invisibly under it. Ref: `…/DiffTab/constants.ts` (`GROUP_HEADER_STICKY_TOP`)
- **2026-12-15** — The vendored `Modal` renders `role="dialog"` but no accessible name, no Escape
  handling and no focus trap. A dialog that must meet them adds its own (`useDialogA11y` in
  `ExportWizard.tsx`: `aria-labelledby` on the dialog, focus in on open, Tab wrap, Escape → close);
  reuse it rather than editing `src/vendor/ui`. Ref: `…/AgentEditor/_components/ExportWizard/ExportWizard.tsx`

## Tool & Library Notes

- **2026-11-20** — `pnpm exec vitest run "src/app/repos/[repoId]/..."` reports `No test files
  found`: the positional filter mangles the `[repoId]`/`[number]` brackets. Filter by a plain
  name fragment instead (`pnpm exec vitest run FindingsPanel`). Why: Vitest treats the
  argument as a pattern, not a literal path. Ref: `client/vitest.config.ts`
- **2026-11-20** — After `git mv` of components while `next dev` is running, fresh page
  loads still log `Failed to read source code from …/<old path>` console errors for the old
  paths, yet the page renders and works (seen in headless Chrome on the PR page, Agent runs
  tab). Don't chase them when checking a refactor; judge by the rendered page.
  Whether a dev-server restart clears them was not verified. Ref: `client/src/components/findings-preview/`
- **2026-11-24** — jsdom's `File`/`Blob` has no `arrayBuffer()` (`TypeError:
  file.arrayBuffer is not a function` in tests). Read uploads with
  `FileReader.readAsDataURL` instead; it works in jsdom and every browser.
  Ref: `client/src/lib/skills.ts` (`fileToBase64`)
- **2026-11-24** — UI checks without Playwright: `google-chrome --headless=new
  --remote-debugging-port=9333 --user-data-dir=<scratch>`, driven over CDP from Node 22's global
  `WebSocket`. Call `Emulation.setFocusEmulationEnabled` first (else `:focus` never matches),
  stub `window.confirm`, and stop Chrome with `kill <pid>`, not `pkill -f` (kills the shell).
- **2026-11-20** — Screenshot popovers in a real browser: jsdom missed two layout bugs (stacked
  badge/title, a horizontal scrollbar). The PR list defaults to `?status=needs_review`, so open
  `?status=all` to see reviewed PRs. Ref: `…/PullsListView/PullsListView.tsx:38`
- **2026-11-25** — Vendored kit quirks: `useToast()` takes a plain string (no link/action),
  so "saved → open it" flows need an inline banner with a `next/link`. `IconName` has no
  `"Pencil"` (TS2322); use the `"Edit"` alias. `Skeleton` takes `height`/`width`, not `h`.
  Ref: `client/src/app/repos/[repoId]/conventions/_components/ConventionsView/ConventionsView.tsx`
- **2026-11-27** — `useFormatter().relativeTime(date)` in a component test logs
  `IntlError: ENVIRONMENT_FALLBACK: The \`now\` parameter wasn't provided` on every render. Pass a
  fixed `now={new Date(...)}` to `NextIntlClientProvider`; then the text is deterministic and
  numeric ("1 day ago", not "yesterday"). Ref: `client/src/app/repos/[repoId]/pulls/[number]/_components/IntentCard/IntentCard.test.tsx`
- **2026-11-27** — Two `next dev` servers in the same `client/` dir share `client/.next`, and the
  last to recompile bakes ITS `NEXT_PUBLIC_API_BASE` into the chunks, so the other one calls the
  wrong API. Run a second instance from a scratch copy (`tar --exclude=./node_modules
  --exclude=./.next`, symlink `node_modules`). `scripts/e2e.sh` can hit this while the dev stack
  runs. Ref: `client/next.config.mjs`, `scripts/e2e.sh`
- **2026-11-27** — The vendored `Button`'s `active` prop only has an effect with
  `kind="tertiary"` (filled `--bg-hover` + primary text); `ghost`/`secondary`/… ignore it, so a
  segmented switch built from ghost buttons shows no selected state (only `aria-pressed`
  changes). Use `kind="tertiary"` for toggle groups and assert `style.background` in tests.
  Ref: `client/src/vendor/ui/primitives/Button.tsx:52`, `DiffTab/_components/SmartDiffHeader`
- **2026-12-05** — jsdom has no `Element.prototype.scrollIntoView`; an effect calling it throws.
  In tests assign a `vi.fn` that records `this` and `delete` it in `afterEach`, so other suites
  see the real (missing) method. Ref: `DiffTab/DiffTab.test.tsx`, `diff-viewer/FileCard/FileCard.test.tsx`
- **2026-12-15** — In jsdom a `FileReader` never finishes while `vi.useFakeTimers()` is on, so a
  test that reads a `Blob` (e.g. a downloaded ZIP) hangs. Call `vi.useRealTimers()` before reading
  it. Ref: `client/src/lib/ci.test.ts` (`downloadBase64Zip`)

## Recurring Errors & Fixes

- **2026-11-24** — `Module not found: Can't resolve './contracts/findings.js'` (500 in `next dev`,
  tests green) on a VALUE import from `@devdigest/shared`. Fixed at the root: `next.config.mjs`
  sets `resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] }`, so value imports work in
  `next dev` and `next build`. Keep it. Ref: `client/next.config.mjs`

## Open Questions

- **2026-11-20** — `FindingCard` logs a React warning ("Updating a style property during
  rerender (borderColor) when a conflicting property is set (borderLeftColor)") every time
  the focused card changes — reproduced with a bare `j` keypress. Likely fix: replace
  `borderColor` with per-side `borderTop/Right/BottomColor`. Not fixed (out of scope of
  `specs/severity-filter.md`). Ref: `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/styles.ts:10`
