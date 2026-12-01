# mcp/ — @devdigest/mcp

Local MCP server over stdio: Claude Code lists review agents, runs one on a PR and reads stored
findings and conventions. Calls the API on :3001; no DB, no secrets. Root map: `../CLAUDE.md`.

## Stack
TypeScript 5.9 · @modelcontextprotocol/server 2 · zod 4 · tsx · vitest 2

## Commands (npm)
- test `npm test` (fake API, plus the real stdio command) · types `npm run typecheck`
- `npm run inspect` — MCP Inspector CLI against the running API (Node ≥ 22.23.4)

## Conventions (non-default)
- No runtime import from another package (the others use zod 3). `src/api.ts` validates only
  the fields the tools use.
- Read-only tools get a `ReadApi` (GET only); only `run_agent_on_pr` gets the `RunApi`.
- Success returns `structuredContent` only, with an empty `content`; a failure is `isError` with
  text that names the next step (`ToolError` takes both). Claude Code shows the model only these.
- Never return an empty "clean" result: failed, cancelled and review-less runs are errors.
- Flat args, and the tool list plus instructions stays ≤ 8,000 characters (tested).

## Gotchas
- stdout carries only MCP messages: log with `console.error`, never `console.log`.
- Start it with `node_modules/.bin/tsx`, not `npm run` (prints to stdout) or `node --import tsx`
  (resolves from the cwd).
- `test/fixtures/*.json` is also parsed by `../server/test/mcp-fixtures.test.ts`. Add a new fixture
  there too, and change fixtures only to match the API.

## Read when
- Tools, env vars, connecting Claude Code → `README.md`
- Routes it calls → `../server/README.md` · why it is like this → `../specs/M4-mcp-server.md`
- Before starting → `INSIGHTS.md` · planned work → `specs/` · deeper docs → `docs/`
