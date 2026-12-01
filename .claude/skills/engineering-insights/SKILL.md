---
name: engineering-insights
description: Records a confirmed, non-obvious engineering finding as a short entry in the INSIGHTS.md of the DevDigest module being worked on (server/, client/, reviewer-core/, e2e/, or the root INSIGHTS.md for cross-module findings), and prunes those files. Use proactively, without being asked, as soon as something is confirmed that a future session would otherwise rediscover the hard way — an approach that worked after others failed, a dead end, an undocumented convention, a tooling quirk, a recurring error and its verified fix, or an open question. Also use at the end of a task that changed code; when a milestone is done or a file passes 30 entries; and when the user says "remember this", "note that", "add an insight", "wrap up", "clean up insights" or "prune insights". Not for generic advice, task logs, or anything a CLAUDE.md, README, spec, git history or the code already states.
---

# Engineering insights

Turns what this session learned into notes the next session reads before it starts
(every module `CLAUDE.md` says "Before starting → `INSIGHTS.md`").

## Category → section of INSIGHTS.md

| Section | Record it when you… |
|---|---|
| What Works | landed an approach that worked, especially after another failed |
| What Doesn't Work | hit a dead end or antipattern (the most skipped section, and the most valuable) |
| Codebase Patterns | found a convention or architectural decision the code doesn't explain itself |
| Tool & Library Notes | hit a quirk of a dependency, CLI, Docker, CI or the test runner |
| Recurring Errors & Fixes | saw an error (quote the exact message) and confirmed its fix |
| Open Questions | left something unexplained or unverified |

No session notes or task logs: the git log and the spec already record what was done.

## Record

1. **Gate.** Record only confirmed findings (fix verified, behaviour reproduced) that pass the
   cold-read test: an agent that reads only this entry knows what to do. If it's obvious from
   the code, or already in a `CLAUDE.md`, README, spec or the git log, skip it.
2. **Route** by the paths the finding is about: `server/**` (including
   `src/modules/repo-intel/`) → `server/INSIGHTS.md`; `client/**`, `reviewer-core/**` and
   `e2e/**` → their own file. Findings spanning more than one module, or about `scripts/`,
   `docs/`, `.github/`, `.claude/` or `docker-compose.yml` → root `INSIGHTS.md`.
3. **Dedupe.** Read the file first. If the finding is already there, add nothing. If it
   corrects or extends an entry, edit that entry in place. If it proves an entry wrong, delete
   it. Git keeps the history. Single entries need no approval, also inside `implement-spec`;
   pruning (below) does.
4. **Write** one bullet of at most 5 lines (the files wrap at ~95 columns) at the end of its
   section (replacing `_None yet._`), with today's date and real names (file, function,
   command, error text). Wrap with a two-space indent:
   ```
   - **YYYY-MM-DD** — <specific fact and what to do>. Why: <cause>. Ref: `path:line`
   ```
5. **Promote** when a finding bites twice or every session needs it: suggest a one-line Gotcha
   for that module's `CLAUDE.md`, a skill edit or a doc change. Make the change only after the
   user agrees, then delete the entry. In a subagent, don't ask: list the promotion in your
   report for the main session, and keep the entry.
6. **Report** in one line which file and section you changed and what the entry says. Then
   carry on.

## Clean up

When a milestone is done, a file passes 30 entries, or the user asks: follow
[PRUNE.md](PRUNE.md). It removes outdated, duplicate and covered entries, promotes the ones
every session needs, and applies changes only after the user approves one table. When unsure,
keep the entry.

Not sure whether a finding clears the bar? See [examples.md](examples.md).
