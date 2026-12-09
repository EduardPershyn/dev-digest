---
name: unit-testing
description: Rules for DevDigest unit tests, the regular `*.test.ts` / `*.test.tsx` files in server/, reviewer-core/, client/ and mcp/ (fixed clock, cleanup after each test, mocks only at I/O boundaries, a fake LLM provider, no snapshots of dynamic output, a comment before each assertion). Use whenever you write, change or review such a test. Not for `*.it.test.ts` integration tests or e2e flows (see TESTING.md).
---

# Unit testing

Applies to regular `*.test.ts` / `*.test.tsx` files only. `*.it.test.ts` (real Postgres) and
`e2e/` flows follow `TESTING.md`. Where a suite lives and how to run it: `TESTING.md`.

## Rules

1. **Use a fixed clock.** Code that reads the time (`Date.now()`, `new Date()`, "2 days ago",
   timeouts, debounce) runs against a pinned clock: `vi.useFakeTimers()` +
   `vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))`, or pass the time in as an argument.
   Never assert against the real current time.

2. **Clean up after each test.** No test depends on another's leftovers. In `afterEach`,
   undo what the test changed: `vi.useRealTimers()`, `vi.restoreAllMocks()`,
   `vi.unstubAllGlobals()` / `vi.unstubAllEnvs()`, temp dirs removed, apps closed
   (`await app.close()`). Client: React Testing Library unmounts automatically; still restore
   timers and a mocked `fetch`.

3. **Mock only I/O boundaries.** Stub what leaves the process: LLM, GitHub, git, network
   (`fetch`), filesystem, secrets. Use the ready-made fakes in `server/src/adapters/mocks.ts`
   (`MockGitHubClient`, `MockGitClient`, `MockEmbedder`, `MockCodeIndex`, `MockSecretsProvider`,
   …). Never mock the module under test or its pure collaborators (prompt building, grounding,
   ranking, Zod parsing): run the real code. Server tests build the app with `buildTestApp`
   (`server/test/helpers/app.ts`), never `buildApp`.

4. **Use a fake provider for LLM interactions.** Never call a real model or need a key. Pass
   `new MockLLMProvider(id, { structured, structuredBySchema, completionText })` from
   `server/src/adapters/mocks.ts` (in the server via `overrides.llm`). Fixtures are validated
   against the request schema, so a wrong fixture fails loudly. Assert on `llm.calls` when the
   test is about what was sent to the model.

5. **Avoid snapshots of dynamic output.** No `toMatchSnapshot` / `toMatchInlineSnapshot` of
   anything holding timestamps, ids, UUIDs, costs, durations, ordering from a `Set`/`Map`, or
   model text. Assert the fields that matter explicitly (`toEqual` on a picked object,
   `toHaveTextContent`, `expect.any(String)` for an id). Never update snapshots with `-u`
   to make a test pass.

6. **Add a comment describing the expected behavior before each assertion.** One short line
   saying what should be true and why, in terms of the requirement, not the code:

   ```ts
   // A finding whose line is outside the diff is dropped by grounding.
   expect(result.findings).toHaveLength(1);
   // One review makes exactly one structured call to the model.
   expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(1);
   ```

   Related assertions about one behaviour may share a comment; expected values come from the
   spec or a hand calculation, never from the code's own output.
