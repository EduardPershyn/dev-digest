# Skills

Reusable AI skills that provide specialized knowledge and workflows. They live in `.claude/skills/` and are shared with the team via version control.

**When a skill applies:** [`pr-self-review/routing.json`](pr-self-review/routing.json) is the one
path → skill map. `implementation-planner`, `implement-spec`, the `reviewer` and `/pr-self-review` all use
it, so a new skill gets an entry there. "Load when" below is the same in words.

## Catalog

| Skill | Scope | Description | Load when |
|-------|-------|-------------|-----------|
| [spec-creator](spec-creator/SKILL.md) | Flow | Manual `/spec-creator`: writes a spec (EARS criteria, edge cases, NFRs, module interactions, provenance, untrusted inputs), analyses designs for gaps, asks the owner; can only write spec files, never plans | The owner types `/spec-creator` to spec a feature or change what a spec asks for |
| [implementation-planner](implementation-planner/SKILL.md) | Flow | Implementation Planner: reviews an approved spec's requirements and recommends improvements, asks single-agent or multi-agent, writes the plan file `<spec>.plan.md` (workflow, design, steps, verification), stops; no specification work | The owner asks to plan or re-plan an approved spec |
| [implement-spec](implement-spec/SKILL.md) | Flow | Carries out a spec: code, checks, review, fixes, result docs | The owner says to implement, continue or fix a spec; new session |
| [onion-architecture](onion-architecture/SKILL.md) | Backend | Onion layering for server/ + reviewer-core: rings, ports/adapters, `pnpm lint:arch` | Adding, moving or reviewing code in `server/src` or `reviewer-core/src`; `lint:arch` fails |
| [fastify-best-practices](fastify-best-practices/SKILL.md) | Backend | Fastify routes, plugins, JSON-schema validation, error handling | Routes, plugins, hooks, `app.ts`, `server/src/platform/` |
| [drizzle-orm-patterns](drizzle-orm-patterns/SKILL.md) | Backend | Drizzle schema, queries, relations, transactions, migrations | `server/src/db/`, repositories, queries, transactions, migrations |
| [postgresql-table-design](postgresql-table-design/SKILL.md) | Backend | Postgres schema design, data types, indexing, constraints | Designing or changing a table, index or migration |
| [next-best-practices](next-best-practices/SKILL.md) | Frontend | Next.js App Router, RSC boundaries, data fetching, optimization | `client/src/app/`, RSC boundaries, route files, Next config |
| [react-best-practices](react-best-practices/SKILL.md) | Frontend | React anti-patterns, state management, hooks rules | Components, hooks and state in `client/` |
| [frontend-ui-architecture](frontend-ui-architecture/SKILL.md) | Frontend | Where code lives in React 19 + Next.js App Router: structure, components, logic layering, server/client boundaries, data access (v1.0.0) | Deciding where client code belongs; reviewing client structure |
| [react-testing-library](react-testing-library/SKILL.md) | Frontend | General-purpose React Testing Library guide with Vitest | Writing or changing client tests |
| [unit-testing](unit-testing/SKILL.md) | Full-stack | Rules for regular `*.test.ts(x)`: fixed clock, cleanup after each test, mock only I/O, fake LLM provider, no snapshots of dynamic output, a comment before each assertion | Writing, changing or reviewing a `*.test.ts(x)` (not `*.it.test.ts`, not e2e) |
| [zod](zod/SKILL.md) | Full-stack | Zod schema validation, parsing, error handling, type inference | Contracts in `vendor/shared`, any schema |
| [typescript-expert](typescript-expert/SKILL.md) | Full-stack | Type-level programming, performance, tooling, migrations | `tsconfig`, type-level problems, `as any`, `@ts-…` |
| [security](security/SKILL.md) | Full-stack | OWASP Top 10:2025, auth, injection, uploads, secrets | Routes, adapters, scripts, workflows, env, untrusted input, process spawning |
| [mermaid-diagram](mermaid-diagram/SKILL.md) | Shared | Mermaid diagrams in markdown (flowcharts, sequence, ERD, …) | Drawing a diagram in docs or specs |
| [engineering-insights](engineering-insights/SKILL.md) | Shared | Append confirmed, non-obvious findings to the module's `INSIGHTS.md` | After a confirmed finding, at the end of a code task, at a milestone's end, "wrap up" |
| [pr-self-review](pr-self-review/SKILL.md) | Shared | Manual `/pr-self-review`: routes the branch diff to the matching skills (`routing.json`), runs repo checks, verdict READY TO MERGE / NOT READY | The owner types `/pr-self-review` |

### Notes on vendored skills

- **security**: its examples assume Express, MongoDB and JWT; none is installed. Take the rule, apply it to Fastify and Drizzle.
- **react-testing-library**: it assumes `user-event` and MSW; neither is installed. Use `fireEvent` and a mocked `fetch`, as the existing client tests do.

## What Are Skills?

Skills are modular packages that extend the AI agent with specialized knowledge and workflows. Unlike `CLAUDE.md` files (always loaded) or subagents (invoked for specific tasks), skills are loaded on-demand when the agent determines they're relevant.

### Skills vs CLAUDE.md vs Agents

| Type | Scope | Loaded | Purpose |
|------|-------|--------|---------|
| **`CLAUDE.md`** | Project / module conventions | Always (root, plus the module you work in) | Persistent guardrails |
| **Skills** (`SKILL.md`) | Domain knowledge, workflows | On demand by the agent, or by `/<name>` | Specialized knowledge |
| **Agents** (`.claude/agents/*.md`) | Delegated tasks | Via the Agent tool | Subagent orchestration |

## Creating New Skills

Each skill has:

- `SKILL.md` — Main skill file with rules and conventions (required)
- `examples.md` — Code examples showing good/bad patterns (recommended)
- `references.md` — Sources and rationale (optional)
