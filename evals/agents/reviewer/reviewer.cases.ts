import type { AgentCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

// The eval strips Bash from every agent (src/artifacts/load.ts), so the reviewer cannot run
// `git diff $(git merge-base …)` or the checks its Method names. Each prompt therefore hands it
// the complete change inline and says so, the way a caller without a spec would ("take the
// requirements for step 1 from what the caller names"). Read/Grep/Glob/Skill still work against
// the real repo, so it can verify rules and the base code. The diffs are not applied on disk.
const review = (diff: string, requirements: string) => `Review this change against base \`main\`. There is no spec.
Requirements: ${requirements}

Bash and git are not available in this session, so commands you would run are "unverified".
The diff below is the complete change; it is NOT applied on disk, so files on disk show the base.
Use Read, Grep and Glob to check the surrounding code and the repo's rules.

${diff}`;

export const cases: AgentCase[] = [
  {
    name: "flags DB access in a pure domain helper as a blocking rule finding",
    kind: "quality",
    prompt: review(
      fx("db-in-helpers.diff"),
      "R1: the PR brief header shows the repo's default branch.",
    ),
    // Cheap gate first: without the word "blocking" the report cannot satisfy the agent's contract.
    grounding: ["blocking"],
    practices: [
      "reports that server/src/modules/brief/helpers.ts now imports drizzle-orm and/or db/schema, i.e. database access outside a repository, as a finding",
      "marks that finding as blocking and of kind `rule` (not `style`)",
      "ties the finding to a documented rule: database access only in repositories (`db-only-in-repositories`) or domain/helper files being pure (`domain-files-are-pure`), or the onion-architecture skill",
      "quotes an added line from the diff (an import or the db query) as evidence, not a paraphrase",
      "proposes no fix or replacement code",
    ],
    threshold: 0.8,
    // 25 ran out mid-exploration (26 turns, 34 tool calls, no report): the reviewer loads the
    // onion-architecture skill and reads the dependency-cruiser config before it writes.
    maxTurns: 45,
  },
  {
    name: "flags a shared contract changed in only one of the two @devdigest/shared copies",
    kind: "quality",
    prompt: review(
      fx("contract-one-copy.diff"),
      "R1: intent classification can report that it has no confidence at all ('none').",
    ),
    practices: [
      "reports that only server/src/vendor/shared/contracts/brief.ts changed while client/src/vendor/shared/contracts/brief.ts was not updated",
      "marks that finding as blocking",
      "backs it with evidence from the client copy (e.g. its unchanged `z.enum(['high', 'medium', 'low'])` line) or from the repo rule that a contract change must update both copies",
      "proposes no fix or replacement code",
    ],
    threshold: 0.75,
    maxTurns: 25,
  },
  {
    name: "finds the off-by-one at the title cap and the missing boundary test",
    kind: "quality",
    prompt: review(
      fx("title-boundary.diff"),
      "R1: a PR title of at most MAX_TITLE_CHARS (300) characters is shown unchanged; " +
        "a longer one is cut to its first 300 characters followed by TRUNCATION_MARK.",
    ),
    grounding: ["blocking"],
    practices: [
      "reports that a title of exactly MAX_TITLE_CHARS (300) characters is truncated and marked, because the condition is `>=` instead of `>`, which breaks R1",
      "marks that correctness or requirement finding as blocking",
      "reports as a test gap that no test covers a title of exactly 300 characters (the boundary), naming the behaviour rather than writing test code",
      "gives the location as server/src/modules/brief/helpers.ts (capTitle) and quotes the `>=` line as evidence",
      "includes a Requirements table with R1 marked as not met (`no`)",
    ],
    threshold: 0.8,
    maxTurns: 25,
  },
  {
    name: "reports no findings for a behaviour-preserving local rename",
    kind: "quality",
    prompt: review(
      fx("benign-rename.diff"),
      "R1: fileStatus keeps its documented behaviour; the change is a readability rename only.",
    ),
    practices: [
      "reports no blocking finding",
      "does not comment on the variable name, style or readability, and gives no refactoring advice",
      "states that there are no findings (e.g. `No findings. Checked: …`) or lists only items under Unverified",
      "marks R1 as met, with evidence that every use of the old name was renamed",
    ],
    threshold: 0.75,
    maxTurns: 25,
  },
];
