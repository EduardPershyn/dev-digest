import { MultiAgentResultsView } from "./_components/MultiAgentResultsView";

/* Route: /multi-agent/[runId] (Multi-Agent Review results, SPEC-04). Thin server entry — the
   polled results read, Columns / Tabs, disagreements and the trace drawer live in
   _components/MultiAgentResultsView. */
export default async function MultiAgentResultsPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return <MultiAgentResultsView runId={runId} />;
}
