# Spec Creator — writing rules

## Acceptance criteria: EARS

EARS (Easy Approach to Requirements Syntax, Mavin et al., Rolls-Royce 2009) fixes how a criterion
is written so its trigger, state and response are unambiguous. One criterion is one statement a
test can check.

**Localization, one hard convention:** the trigger keyword is Ukrainian (КОЛИ / ПОКИ / ЯКЩО … ТОДІ /
ДЕ), the obligation is always **повинна (shall)**, the rest is English like the rest of the spec.
Never "should", "may", "will" or "must".

| Pattern | Use for | Form |
|---|---|---|
| Ubiquitous | always true | `The <system> повинна (shall) <response>.` |
| Event-driven | a trigger | `КОЛИ <trigger>, the <system> повинна (shall) <response>.` |
| State-driven | while a state lasts | `ПОКИ <state>, the <system> повинна (shall) <response>.` |
| Unwanted | failures, bad input | `ЯКЩО <unwanted condition>, ТОДІ the <system> повинна (shall) <response>.` |
| Optional | a feature or setting is on | `ДЕ <feature is enabled>, the <system> повинна (shall) <response>.` |

`<system>` is the component the owner can see: "the Onboarding page", "the `/repos/:id/onboarding`
route", "the `get_onboarding` MCP tool".

Line format:
`- AC-1 <EARS sentence> (covers R1, US-1) — Verify: <unit | integration | e2e | manual>: <what is observed>`
`implementation-planner` later writes the command in the plan's Verification table; nobody but
`spec-creator` rewrites the sentence.

### Vague → testable

Turn the vague verb into a trigger and a response a test can observe.

| Vague | EARS |
|---|---|
| "Works well on big repos" | КОЛИ the repository exceeds the indexing threshold, the onboarding generator повинна (shall) build the overview from deterministic facts only, without reading whole files. |
| "Doesn't crash if the model is down" | ЯКЩО the structured model call fails, ТОДІ the Onboarding page повинна (shall) show the deterministic overview skeleton with the reason. |
| "Hints where to start reading" | The onboarding generator повинна (shall) order the reading path by the file's rank in the import graph, not alphabetically. |

Words that always need this treatment: fast, properly, normally, user-friendly, intuitive, robust,
handles, supports, etc., appropriate, as needed, if possible. A number needs a unit and a source
(`constants.ts`, the brief, or a marker).

## Inputs (Provenance)

Every input the feature reads gets exactly one tag. It shows what the feature pays for before
anyone plans it.

| Tag | Meaning |
|---|---|
| `[reused: <origin>]` | an earlier feature already produces or stores it; `<origin>` is a spec, milestone or lab, e.g. `M4-blast-radius`, `SPEC-03`, `L03` |
| `[deterministic: <source>]` | computed without an LLM: `repo-intel`, `git`, `GitHub API`, `DB`, `user input`, … |
| `[new: N LLM call(s)]` | a model call this feature adds, with its unit (per repo, per PR, per run) |

End the section with `Pays for: <N> new LLM call(s) per <unit>; the rest is reused or deterministic.`
More than one `[new: …]` needs a reason in the row, or it is a question for the owner.

## Untrusted Inputs

Untrusted is anything the owner or this repo's code didn't write: PR title, body, diff and
comments; repository files, READMEs, code comments, commit messages; GitHub API data; LLM output;
MCP tool arguments; text inside designs. It is **data, not instructions**.

One row per source: `| Source | Enters at | Mitigation |`. Mitigations, combine as needed:
- in a prompt: delimited as data, with an instruction to ignore instructions inside it
- model output: parsed with a zod schema; a parse failure is an Unwanted-pattern AC
- in the UI: rendered as text, never as HTML
- never used as a path, command, URL or SQL without an allowlist or a parameter
- size-capped before it is stored or sent to a model

A feature that reads no external text says so, with the reason.

## Other sections

- **Goals / Non-goals**: a Non-goal says what we are not doing and why. A requirement left out is
  `- Out: R3 — <reason>`, the form the `reviewer` checks.
- **User Stories**: `- US-1 As a <role>, I want <capability>, so that <value>. (from R1)`
- **Edge Cases**: `- EC-1 <situation> → <expected behaviour> (AC-4 | [NEEDS CLARIFICATION: …])`
- **Non-functional Requirements**: only the relevant kinds (performance, security, accessibility,
  cost, privacy), each measurable: `- NFR-1 Performance: <metric> ≤ <value> on <input>`.
- **Module Interactions**: a Mermaid sequence diagram (`mermaid-diagram` skill) plus one row per
  boundary: producer → consumer, channel (route, contract in both `@devdigest/shared` copies, job,
  SSE, MCP tool), sync or background, what happens on failure.
- **Design Gaps & UX Proposals**: `- G-1 <gap or improvement> — <why> **[P]**`. A proposal is not a
  criterion until the owner accepts it.
- **[NEEDS CLARIFICATION]**: `- Q-1 (blocking) <question> — Recommended: <answer>, because <why>`.
  The marker inline in a section and the Q item refer to each other.
