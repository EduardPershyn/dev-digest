// Runs YOUR `reviewer` agent on the cases written for upstream's `architecture-reviewer`, unchanged.
// Those cases expect that agent's own report format (rule ids such as `inward-only-dependencies`,
// critical/high/... severities, a final PASS/FAIL gate), so some practices measure format fit,
// not review quality. Read the per-practice verdicts, not just pass/fail.
import { describeAgent, runAgentCases } from "../../src/index.js";
import { cases } from "../architecture-reviewer/architecture-reviewer.cases.js";

describeAgent("reviewer (architecture-reviewer cases)", () => runAgentCases("reviewer", cases));
