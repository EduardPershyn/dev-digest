import { ConfigureRunView } from "./_components/ConfigureRunView";

/* Route: /multi-agent (Multi-Agent Review → Configure Run, SPEC-04). Thin server entry —
   the PR and agent pickers, estimates and the run button live in _components/ConfigureRunView. */
export default function MultiAgentConfigurePage() {
  return <ConfigureRunView />;
}
