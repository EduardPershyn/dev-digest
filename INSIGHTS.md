# Insights — cross-module

Findings that span more than one package, or concern `scripts/`, `docs/`, `.github/`,
`.claude/` or `docker-compose.yml`. Module-specific lessons go in `<module>/INSIGHTS.md`.

Written by the `engineering-insights` skill (`.claude/skills/engineering-insights/`).
Entries are at most 5 lines; edit or delete them when they go stale, and prune per the
skill's `PRUNE.md`. No session notes. Entry format:

```
- **YYYY-MM-DD** — <specific fact and what to do>. Why: <cause>. Ref: `path:line`
```

## What Works

- **2026-11-25** — `gh pr create` / `gh run …` here need `--repo EduardPershyn/dev-digest`: the
  clone also has an `upstream` remote, so `gh` can't pick the base repo (fails "failed to
  determine base repo"). If local `main` is ahead of GitHub `main`, open experiment PRs against
  a pushed base branch (`exp/<name>-base`), not `main`. Ref: PR #2
- **2026-11-25** — To check that `server/src/db/seed-skills.ts` still mirrors `docs/skills/*.md`,
  run each file through `extractSkill` from `server/src/modules/skills/import-parser.ts` and
  compare name / description / type / body (body = `.trim()`). That is the same parser the
  Import button uses, so a match means importing the doc gives the seeded skill.

## What Doesn't Work

- **2026-11-29** — A 7-agent suite with regex guard hooks cost too much: every agent started cold
  and re-read the same files, and plans ran 370–710 lines. The 3-agent version (until 2026-12-01)
  lost decisions in handovers, and its reviewer edited what it judged. Now two flow skills and one
  read-only `reviewer`; git writes ask via `permissions.ask`, not hooks. Don't add agents back.
  Ref: `.claude/agents/README.md`, `specs/agent-flow.md`

## Codebase Patterns

- **2026-11-25** — `@devdigest/shared` `contracts/skills.ts` imports `contracts/knowledge.ts`
  (for `SkillType`), so a schema in `knowledge.ts` cannot use `SkillName` without a cycle.
  Put such contracts in a new contracts file (as `contracts/conventions.ts` does) and add it
  to **both** `index.ts` barrels. Ref: `server/src/vendor/shared/contracts/conventions.ts`
- **2026-12-10** — A server test can compare the two `@devdigest/shared` copies only as file
  text (`readFileSync`), not by importing `client/src/vendor/shared`: the `server-unit` workflow
  installs no `client/node_modules`, so the client copy's `import 'zod'` fails in CI. Keep a
  contract shared byte-for-byte in its own file. Ref: `server/test/evals-contracts.test.ts`
- **2026-11-27** — The "latest `kind:'review'` review per agent" rule exists three times on
  purpose: `server/src/modules/smart-diff/helpers.ts`, its client mirror `…/DiffTab/helpers.ts`,
  and the older `server/src/modules/pulls/findings-summary.ts` (which does not filter `kind`).
  Each has a table test with the same scenarios; change them together.

## Tool & Library Notes

- **2026-11-24** — Node 22's `node --test <directory>` fails with MODULE_NOT_FOUND. Pass the
  file (`node --test .claude/skills/pr-self-review/scripts/gate.test.mjs`) or a glob instead.
- **2026-11-25** — From Claude Code's sandboxed shell, `git push`/`fetch` over the ssh remote
  fails ("Permission denied (publickey)"). Pushing over HTTPS with gh's token works:
  `git -c credential.helper= -c credential.helper='!gh auth git-credential' push https://github.com/EduardPershyn/dev-digest.git <branch>`.
- **2026-11-27** — In `.claude/agents/*.md`, don't rely on `permissionMode` to restrict an
  agent: it is ignored when the parent runs in auto / acceptEdits / bypassPermissions. Leave
  `Agent` out of `tools` so it can't spawn agents. Bash can still write files; that is accepted
  (no repo-wide guard hooks since 2026-11-29). Ref: https://code.claude.com/docs/en/sub-agents
- **2026-12-01** — Test a `permissions.ask` rule without a person: `claude -p --permission-mode auto
  --output-format json "<run these commands>"` denies what would prompt, listed in
  `.permission_denials`; use `--dry-run` forms. `Bash(git merge *)` does not match `git merge-base`.
  `claude -p --agent reviewer` loads an edited agent without restarting your session.
  Ref: `.claude/settings.json`
- **2026-12-03** — To confine a skill, put `hooks: PreToolUse` and `disallowed-tools` in its SKILL.md
  frontmatter; they apply only while it runs. `allowed-tools` only grants. End the hook command
  `|| exit 2`, since a crashed hook otherwise lets the call through. Verified with
  `claude -p --permission-mode acceptEdits "/spec-creator <write outside specs>"` → denied.
  Ref: `.claude/skills/spec-creator/SKILL.md`
- **2026-12-15** — In an emdash worktree there is no `server/.env`: `pnpm db:generate` still works
  (drizzle.config.ts has a default URL) but `pnpm db:migrate` fails "DATABASE_URL is required". Pass
  it: `DATABASE_URL=postgres://devdigest:devdigest@localhost:5432/devdigest pnpm db:migrate` (the
  dev DB is shared with the main checkout). Ref: `server/src/db/migrate.ts`

## Recurring Errors & Fixes

- **2026-12-15** — `sh: 1: tsc: not found` / `Command "vitest" not found` in a fresh git worktree
  (e.g. `~/emdash/worktrees/…`): worktrees share no `node_modules`. Install per package before any
  check: `pnpm install --frozen-lockfile` in `server/` and `client/`, `npm ci` in `reviewer-core/`
  (server typecheck needs it), `mcp/` and `e2e/`. Ref: root `CLAUDE.md` (Commands)

## Open Questions

- **2026-11-25** — Keep rate of the Conventions Extractor with a cheap model is unmeasured: no
  real-model extraction has been run yet. If many candidates are dropped as
  `snippet-not-found`, consider numbering lines in the input and asking for a line range
  (spec Open question 4). Ref: `server/src/modules/conventions/evidence.ts`
