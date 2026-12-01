# Agent workflow

Skills do the work, one agent judges it. The skill and agent files are the source of truth; this
page shows only the flow. Agents load at session start: after editing one, start a new session.

## Flow per spec

| # | Step | Done by | Ends with |
|---|---|---|---|
| 1 | Plan | skill [plan-spec](../skills/plan-spec/SKILL.md), session A | a `draft` spec with every R mapped, listed in the index |
| — | Gate 1 | owner says implement | the spec and its **[P]** items are agreed |
| 2 | Implement | skill [implement-spec](../skills/implement-spec/SKILL.md), new session B | every step `[x]` |
| 3 | Checks (below) | `implement-spec` | all pass |
| 4 | Review | agent [reviewer](reviewer.md), fresh context, called by `implement-spec` | nothing blocks; at most 2 rounds |
| 5 | Result docs, insights, `done` | `implement-spec` | the report |
| — | Gate 2 | owner: optional `/pr-self-review`, commit, merge | rejected findings (`[-]`) seen |

- A code problem goes back to step 2. A spec problem, or a second round that still blocks, goes
  to the owner.
- Progress is on disk: step markers and Open findings in the spec, changes in the working tree.
  A new session can continue after any step.
- **Checks**: `typecheck` and the test suite of each touched package (commands in the module's
  `CLAUDE.md` and `TESTING.md`), `pnpm lint:arch` in `server/` for server or reviewer-core changes
  (client layering is `src/test/architecture.test.ts`, part of its suite), `./scripts/e2e.sh` when
  a flow or seed data changed, and `gate.test.mjs` (`TESTING.md`) when a skill changed.
- **Reopen**: when a `done` spec turns out broken, the main session sets it back to `in-progress`
  and adds the problem to its Open findings as round 0. The flow goes to step 2 and the 2-round
  count starts again.
- **Milestone end**: after its last spec, the main session prunes the touched `INSIGHTS.md` files
  and the root one (`engineering-insights` → `PRUNE.md`), with the owner's approval.

## Who writes what

| Part | Type | Writes |
|---|---|---|
| `plan-spec` | skill | the spec, its index row |
| `implement-spec` | skill | code, tests, spec status, step markers, Open findings, result docs, `INSIGHTS.md` |
| `reviewer` | agent, `sonnet` (`opus` for a milestone's last spec) | nothing; returns findings |

## Rules for this folder

- An agent's limits come from its `tools` list and its prompt. Repo-wide limits are `permissions`
  in `.claude/settings.json` (git writes ask first); there is no guard hook.
- Agents judge; they don't write and don't spawn agents. Wide reading and web research go to the
  built-in agents.
- Prompts don't restate CLAUDE.md, specs or skills. Subagents load CLAUDE.md themselves; the
  path → skill map is `.claude/skills/pr-self-review/routing.json`.
- An unquoted `: ` or ` #` in `description:` breaks the frontmatter YAML and the agent (or
  skill) silently doesn't load. Use "—" or quote the value. After editing, run
  `python3 -c "import sys,yaml;[yaml.safe_load(open(f).read().split('---')[1]) for f in sys.argv[1:]]" .claude/agents/[!R]*.md .claude/skills/*/SKILL.md`.
- To add an agent or a flow skill, first show that an existing one can't do the job. Then add one
  row here.
- **Frozen until M4 is done.** After that, change the flow only for a problem M4 showed.
- Why it looks like this (2026-12-01): with several agents writing during one spec, handovers lost
  the reasons behind decisions, a subagent couldn't ask the owner, and the agent that judged the
  work also edited it. Nobody noticed a requirement the spec left out. Earlier (2026-11-29), a
  7-agent suite with guard hooks cost too much: every agent re-read the same files, and separate
  plans ran to 370–710 lines. Full reasons: `specs/agent-flow.md`.
