# Project subagents

The agent files are the source of truth. This page shows only who does what. Agents load at
session start; after adding or editing one, restart the session or run `/agents`.

## Flow per spec

1. **Plan** (main session): read the spec, ask the user all open questions in one batch, then
   write the spec's `## Steps` section (`specs/README.md`). The user sets the spec to `accepted`.
2. **Implement**: the main session does small specs. For big ones it hands the spec path to
   `implementer`. Whoever implements sets `Status: in-progress` and the step markers, as in
   the implementer's Input section.
3. **Checks**: `typecheck` and the test suite of each touched package (commands in the
   module's `CLAUDE.md` and `TESTING.md`), `pnpm lint:arch` in `server/` for server or
   reviewer-core changes (client layering is `src/test/architecture.test.ts`, part of its
   suite), plus `./scripts/e2e.sh` when a flow or seed data changed.
4. **Review**: run `reviewer` once with the spec path (pass `model: opus` for a milestone's
   last spec). It reviews only uncommitted changes, so nothing is committed between step 2 and
   here. Blocking findings go back to step 2. The `implementer` gets the spec path plus the
   report, then resumes the `in-progress` spec and fixes them; for a small spec the main session
   fixes them itself. After 2 rounds that still find blocking issues, stop and ask the user.
   The `reviewer` ticks each acceptance criterion it verified as met.
5. **Docs**: when a review has no blocking findings, the `reviewer` updates the result docs in
   the same run. (`INSIGHTS.md` is updated earlier, by the spec's last step during step 2.)
6. **Close** (main session): once the review passes, set the spec's `Status:` to `done` and
   update its row in the `specs/README.md` index, so the change goes into the same commit.
   `manual` criteria (demo video, PR description) are left for the user. If it was a
   milestone's last spec, prune the touched `INSIGHTS.md` files and the root one
   (`engineering-insights` → `PRUNE.md`).
7. **Ship**: optionally `/pr-self-review` (manual), then the user commits.

`researcher` can be called at any step.

## Agents

| Agent | Does | Model | Writes |
|---|---|---|---|
| [researcher](researcher.md) | Answers a question from the repo or the web, with evidence | `sonnet` | nothing |
| [implementer](implementer.md) | Carries out an accepted spec, resumes an `in-progress` one, or fixes a review's findings | `inherit` | code, tests, `INSIGHTS.md`, its spec's status line and step markers |
| [reviewer](reviewer.md) | Checks the uncommitted changes against spec criteria, architecture rules and test gaps in a fresh context, then updates the result docs if nothing blocks | `sonnet` (the caller passes `opus` for a milestone's last spec) | result docs, and ticks verified acceptance criteria in its spec (see its prompt) |

## Rules for this folder

- Each agent's limits come from its `tools` list and its prompt. Repo-wide limits are
  `permissions` in `.claude/settings.json`; there is no guard hook.
- Prompts don't restate CLAUDE.md, specs or skills. Subagents load CLAUDE.md themselves; the
  path → skill map is `.claude/skills/pr-self-review/routing.json`.
- Subagents never edit specs, `CLAUDE.md` files or `.claude/**`; they propose changes in their
  report. Exceptions: the `implementer` sets its spec's status line and step markers; the
  `reviewer` ticks the acceptance criteria it verified as met.
- Agents don't spawn agents. The main session passes reports on.
- An unquoted `: ` or ` #` in `description:` breaks the frontmatter YAML and the agent (or
  skill) silently doesn't load. Use "—" or quote the value. After editing, run
  `python3 -c "import sys,yaml;[yaml.safe_load(open(f).read().split('---')[1]) for f in sys.argv[1:]]" .claude/agents/[!R]*.md .claude/skills/*/SKILL.md`.
- To add an agent, first show that the main session or an existing agent can't do the job.
  Then add one row here.
- Why it looks like this (2026-11-29): a 7-agent suite with guard hooks cost too much. Every
  agent started cold and re-read the same files, and separate plans ran to 370–710 lines. So
  planning stays in the main session and lives in the spec's `## Steps`.
