import { describeAgent, runAgentCases } from "../../src/index.js";
import { cases } from "./reviewer.cases.js";

describeAgent("reviewer", () => runAgentCases("reviewer", cases));
