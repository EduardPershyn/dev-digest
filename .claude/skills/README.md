# Skills

Reusable AI skills that provide specialized knowledge and workflows. They live in `.claude/skills/` and are shared with the team via version control.

**When a skill applies:** [`pr-self-review/routing.json`](pr-self-review/routing.json) is the one
path → skill map. Spec steps, the `implementer`, the `reviewer` and `/pr-self-review` all use it,
so a new skill gets an entry there.

## Catalog

| Skill | Scope | Description |
|-------|-------|-------------|
| [onion-architecture](onion-architecture/SKILL.md) | Backend | Onion layering for server/ + reviewer-core: rings, ports/adapters, `pnpm lint:arch` |
| [fastify-best-practices](fastify-best-practices/SKILL.md) | Backend | Fastify routes, plugins, JSON-schema validation, error handling |
| [drizzle-orm-patterns](drizzle-orm-patterns/SKILL.md) | Backend | Drizzle schema, queries, relations, transactions, migrations |
| [postgresql-table-design](postgresql-table-design/SKILL.md) | Backend | Postgres schema design, data types, indexing, constraints |
| [next-best-practices](next-best-practices/SKILL.md) | Frontend | Next.js App Router, RSC boundaries, data fetching, optimization |
| [react-best-practices](react-best-practices/SKILL.md) | Frontend | React anti-patterns, state management, hooks rules |
| [frontend-ui-architecture](frontend-ui-architecture/SKILL.md) | Frontend | Where code lives in React 19 + Next.js App Router: structure, components, logic layering, server/client boundaries, data access (v1.0.0) |
| [react-testing-library](react-testing-library/SKILL.md) | Frontend | General-purpose React Testing Library guide with Vitest |
| [zod](zod/SKILL.md) | Full-stack | Zod schema validation, parsing, error handling, type inference |
| [typescript-expert](typescript-expert/SKILL.md) | Full-stack | Type-level programming, performance, tooling, migrations |
| [security](security/SKILL.md) | Full-stack | OWASP Top 10:2025, auth, injection, uploads, secrets |
| [mermaid-diagram](mermaid-diagram/SKILL.md) | Shared | Mermaid diagrams in markdown (flowcharts, sequence, ERD, …) |
| [engineering-insights](engineering-insights/SKILL.md) | Shared | Append confirmed, non-obvious findings to the module's `INSIGHTS.md` |
| [pr-self-review](pr-self-review/SKILL.md) | Shared | Manual `/pr-self-review`: routes the branch diff to the matching skills (`routing.json`), runs repo checks, verdict READY TO MERGE / NOT READY |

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
