import { CiRunsView } from "./_components/CiRunsView";

/* Route: /ci-runs (CI Runs, SPEC-04). Thin server entry — the runs table, the
   Refresh button and the degraded banner live in _components/CiRunsView. */
export default function CiRunsPage() {
  return <CiRunsView />;
}
