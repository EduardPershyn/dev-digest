# docs/ — cross-module documentation

Documentation that spans more than one package. Package-specific docs live in
`<package>/README.md` (entry point) and `<package>/docs/` (deeper material).

| Doc | Read when |
|-----|-----------|
| [`architecture.md`](architecture.md) | changing how packages interact, or the end-to-end review flow |
| [`../mcp/README.md`](../mcp/README.md) | connecting Claude Code to DevDigest, or changing an MCP tool |
| [`../agent-runner/README.md`](../agent-runner/README.md) | changing the CI runner that Export to CI ships into a repository (`server/README.md` → Export to CI) |
| [`agent-prompts/`](agent-prompts/README.md) | writing or changing a reviewer agent's system prompt |

Related: [`../README.md`](../README.md) (overview, quick start) ·
[`../TESTING.md`](../TESTING.md) (test strategy) · [`../specs/`](../specs/README.md) (planned work).

**Rule:** docs describe how things *are*. Planned or in-progress work belongs in `specs/`.
