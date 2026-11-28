# Cleaning up INSIGHTS.md

Run this in the main session, not in a subagent. Moving an entry into a `CLAUDE.md` or a skill
needs the user's approval.

## When

- A milestone is done: clean the files it touched, plus the root file.
- A file passes 30 entries.
- The user says "clean up insights", "prune insights" or similar.

## When in doubt, keep

If you're not sure whether to delete, merge or move an entry, keep it. Mark it `keep (unsure)`
in the table, with the reason. The user may decide otherwise. Deleting is reversible through
git, but only if someone notices; a kept entry costs only a few tokens.

## Steps

1. **Read all five files**: `INSIGHTS.md`, `server/INSIGHTS.md`, `client/INSIGHTS.md`,
   `reviewer-core/INSIGHTS.md`, `e2e/INSIGHTS.md`. Duplicates and wrong routing show up only
   across files.
2. **Outdated?** For each entry, open its `Ref:` and check that the fact still holds. Use
   `git log --format='%cs %h %s' -- <path>` to see what changed since the entry's date. Delete
   only when it's clearly outdated:
   - the file, function or tool is gone and nothing replaced it;
   - the code now does the opposite of what the entry says;
   - a later entry corrects it (older entries may say `(superseded YYYY-MM-DD)`).

   If the code changed but the fact may still hold, keep the entry and fix its `Ref:`. An entry
   that names code but has no `Ref:` gets one (`fix ref`).
3. **Already covered?** If a `CLAUDE.md`, README, `docs/`, spec, skill, test or the code now
   states the fact, delete the entry and cite where it lives now. Entries marked `(promoted)`
   are covered by definition.
4. **Duplicates**: when two entries state the same fact, in the same file or in different
   files, merge them into one. Keep the most specific wording, all useful refs and the
   earliest date.
5. **Promote** what every session needs, so it lives where it's read:

   | The entry is… | Move it to |
   |---|---|
   | a trap every session in that module must know | one line under Gotchas in that module's `CLAUDE.md` (root `CLAUDE.md` if cross-module) |
   | a repeatable "how we do X" | the skill that covers X |
   | a description of how the built system works | the module `README.md` or `docs/` page for it |
   | a bug that must not come back | a regression test in that package (placement per `TESTING.md`) |

   Write the moved text in the target's own style and length. Delete the entry only after the
   move is done.
6. **Re-route**: move an entry that sits in the wrong file (see "Route" in `SKILL.md`) or the
   wrong section.
7. **Session Notes** (legacy section): a note that only says what was done is covered by git
   and the spec, so delete it. If it holds a fact a future session needs, rewrite that fact as
   an entry in the right section first. Drop the section once it is empty.
8. **Open Questions**: if a question is answered, delete it or rewrite it as an entry in the
   right section. If it has stayed open for more than one milestone, ask the user whether it
   still matters; keep it by default.
9. **Too long**: an entry over 5 lines, or with nested sub-bullets, gets `shorten`: keep the
   fact, what to do, the cause and the refs; drop the narrative. If the detail is needed, it
   belongs in a doc or skill instead (`promote`).
10. **Over the cap**: if a file still has more than 30 entries, propose dropping the least
    useful ones, such as one-off quirks of a tool that's no longer used, or facts a grep finds
    in seconds. Propose these only; when unsure, keep.
11. **Ask once**: show the user one table for all files, then wait for approval.

    | # | File | Entry (date, first words) | Action | Target or reason |
    |---|---|---|---|---|
    | 1 | `server/INSIGHTS.md` | 2026-11-19 "Tests that import…" | promote | `server/CLAUDE.md` Gotchas: bites every DB test |

    Actions: `delete` · `merge with #n` · `promote → <path>` · `move → <file>#<section>` ·
    `fix ref` · `shorten` · `keep` · `keep (unsure)`. Leave out entries that are a plain `keep` with
    nothing to report; give only their count.
12. **Apply** what was approved, and only that. Put `_None yet._` back in any section left
    empty. Every entry stays at most 5 lines.
13. **Report** one line per file: entries before → after, and the docs, skills or tests
    changed.
