# Agent workflow

Skills do the work, one agent judges it. The skill and agent files are the source of truth; this
page shows only the flow. Agents load at session start: after editing one, start a new session.

## Flow per spec

| # | Step | Done by | Ends with |
|---|---|---|---|
| 0 | Specify | skill [spec-creator](../skills/spec-creator/SKILL.md), manual `/spec-creator`, session A | a `draft` spec: every R mapped to an EARS criterion or an Out entry, designs analysed, questions asked, listed in the index with its `SPEC-NN` |
| — | Gate 0 | owner approves the spec | no `[NEEDS CLARIFICATION]` left; `spec-creator` sets `approved` |
| 1 | Plan | skill [implementation-planner](../skills/implementation-planner/SKILL.md), session A | requirement review with recommendations; the owner's workflow choice; the plan file `<spec>.plan.md`: design, ≤ 8 steps with Checks, a Verification command per criterion |
| — | Gate 1 | owner says implement | the plan and its **[P]** items are agreed |
| 2 | Implement | skill [implement-spec](../skills/implement-spec/SKILL.md), new session B; `multi-agent`: plus one built-in `general-purpose` agent per lane | every step `[x]` |
| 3 | Checks (below) | `implement-spec` | all pass |
| 4 | Review | agent [reviewer](reviewer.md), fresh context, called by `implement-spec` | nothing blocks; at most 2 rounds |
| 5 | Result docs, insights, `done` | `implement-spec` | the report |
| — | Gate 2 | owner: optional `/pr-self-review`, commit, merge | rejected findings (`[-]`) seen |

- A code problem goes back to step 2. A plan problem goes back to step 1, a gap in what the spec
  asks for to step 0. A second round that still blocks goes to the owner.
- Progress is on disk: the status in the spec, step markers and Open findings in its plan, changes
  in the working tree.
  A new session can continue after any step.
- **Checks**: `typecheck` and the test suite of each touched package (commands in the module's
  `CLAUDE.md` and `TESTING.md`), `pnpm lint:arch` in `server/` for server or reviewer-core changes
  (client layering is `src/test/architecture.test.ts`, part of its suite), `./scripts/e2e.sh` when
  a flow or seed data changed, `gate.test.mjs` (`TESTING.md`) when a skill changed, and
  `spec-creator/scripts/guard.test.mjs` when that skill's guard changed.
- **Reopen**: when a `done` spec turns out broken, the main session sets it back to `in-progress`
  and adds the problem to its plan's Open findings as round 0. The flow goes to step 2 and the 2-round
  count starts again.
- **Milestone end**: after its last spec, the main session prunes the touched `INSIGHTS.md` files
  and the root one (`engineering-insights` → `PRUNE.md`), with the owner's approval.

## Who writes what

| Part | Type | Writes |
|---|---|---|
| `spec-creator` | skill, manual | the spec (never a `*.plan.md`), its index row; the `Superseded by` line of an older spec. A skill-scoped hook denies every other write |
| `implementation-planner` | skill | the plan file `<spec>.plan.md` only; requirement changes go back to `/spec-creator` |
| lane agents (`multi-agent` only) | built-in `general-purpose`, started by `implement-spec` | code and tests in their lane's Files; never the spec or plan |
| `implement-spec` | skill | code, tests, spec status, the plan's step markers and Open findings, result docs, `INSIGHTS.md` |
| `reviewer` | agent, `sonnet` (`opus` for a milestone's last spec) | nothing; returns findings |

## Rules for this folder

- An agent's limits come from its `tools` list and its prompt. Repo-wide limits are `permissions`
  in `.claude/settings.json` (git writes ask first). The one guard hook is `spec-creator`'s, in its
  SKILL.md frontmatter: a deterministic path check (`scripts/guard.mjs`, tested), active only while
  that skill runs, that keeps it to spec files.
- Agents defined here judge; they don't write and don't spawn agents. The only writing subagents
  are `implement-spec`'s lane agents in a `multi-agent` plan, which the owner chooses per spec. Wide reading and web research go to the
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
- Step 0 (2026-12-03): `plan-spec` wrote what and how in one pass, never looked at the designs and
  could write anywhere. The owner wanted the Specification (EARS, provenance, untrusted inputs)
  agreed before planning, by a skill that can only write spec files, so `spec-creator` was added
  and `plan-spec` became `implementation-planner`: plans only, after reviewing the requirements,
  with a single- or multi-agent workflow the owner picks per spec.
- Plan file (2026-12-05): the owner wanted the plan out of the spec, so each spec now has its own
  `<spec>.plan.md` next to it. The spec stays the agreed "what"; re-planning and progress
  (markers, Open findings) no longer touch it, and `spec-creator`'s guard denies `*.plan.md`.
  SPEC-01 and SPEC-02 keep their `# Plan` part.
