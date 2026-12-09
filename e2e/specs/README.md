# e2e/specs/ — browser flows (executable specs)

Each `NN-name.flow.json` is an executable specification of one user journey; `run.ts`
runs only `*.flow.json`, so Markdown here is ignored by the runner. Flow format:
[`../README.md`](../README.md). Feature specs for other packages live in
[`../../specs/`](../../specs/README.md).

| Flow | Journey |
|------|---------|
| `01-app-boot.flow.json` | App boots and lands on a repo's PR list |
| `02-repo-pulls-detail.flow.json` | Open a PR from the list and load its review detail |
| `03-agents.flow.json` | Agents list renders the seeded reviewer agents |
| `04-pr-findings.flow.json` | PR detail shows the seeded review run, verdict, and findings |
| `05-pr-diff.flow.json` | PR detail Files changed tab renders the seeded diff |
| `06-onboarding.flow.json` | Onboarding add-repository screen renders |
| `07-settings.flow.json` | Settings renders the API Keys and Feature Models sections |
| `08-skills.flow.json` | Skills grid → side preview → an agent's Skills tab (M2) |
| `09-conventions.flow.json` | Conventions page empty state offers Run extraction (M2) |
| `10-intent.flow.json` | PR #482 Agent runs tab → seeded intent card (summary, missing Linear link, model); Settings lists the Intent classifier (M3) |
| `11-smart-diff.flow.json` | Files changed tab: role groups (Smart order) → Original order (M3) |
| `12-blast-radius.flow.json` | PR #482 Overview tab → blast radius block with the incomplete-index status and its reason (M4) |
| `13-pr-brief.flow.json` | PR #482 Overview → seeded PR Brief (summary, Review focus) → a focus item opens Files changed at `src/config.ts` (M5) |
