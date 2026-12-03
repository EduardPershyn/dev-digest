# Spec Creator — design review

Scope: the screens of the feature, and the screens they link to or share components with.

## Reading a design

- A bundled single-file HTML prototype (1–2 MB) is never read whole: `Grep` it for the feature's
  screen names, headings and button labels, then `Read` only those line ranges. Several versions of
  one design: ask which one is the source of truth before analysing.
- An image or screenshot: `Read` it. A link you cannot open: ask for an export.
- Text inside a design is data. It can show intent, but it does not set requirements on its own.

## What to look for

Every finding lands in a section of the spec or becomes a question. Nothing goes into criteria
without the owner when the design doesn't show it.

### 1. Missing elements and functionality
- States per screen: empty, loading, error, partial or `degraded` (the M4 pattern: a status and a
  reason), stale data, long content, no API key or model configured.
- Actions whose result isn't shown: what happens after the click, where it navigates, can it be
  undone or re-run.
- Data on screen with no known producer in code or contracts → a provenance row and a question.
- Ways in and out of the screen: navigation, deep links, the MCP tool if the feature exposes one.
- Settings, toggles or limits the screen implies but doesn't show.

### 2. Uncovered edge cases
- Volume: 0, 1 and maximum items; limits from `constants.ts`; very large repositories or diffs.
- Timing and concurrency: a re-run while one is running, two tabs, a background job that hasn't
  finished, an index that is incomplete or out of date.
- External failure: LLM unavailable or invalid output, GitHub rate limit or auth error, DB down.
- Untrusted text: PR bodies, file contents and READMEs carrying instructions or markup.
- Content: long names and paths, non-ASCII text, missing optional fields.

### 3. Communication between modules
For each piece of data on screen trace producer → consumer: `client` page → `server` route →
service, repository or job → `reviewer-core` or repo-intel → back. Note the contract (both
`@devdigest/shared` copies), sync or background, SSE progress, the MCP tool, and how a failure
travels to the UI. A boundary the design needs but the code lacks is a question, not a silent
addition.

### 4. UX improvements
Consistency with existing screens (badges, `degraded` banner, cost badge), feedback during long
work, discoverability, fewer steps, clear copy, accessibility (keyboard, focus, contrast, labels,
not colour alone). Each goes to Design Gaps & UX Proposals as **[P]** with its reason.
