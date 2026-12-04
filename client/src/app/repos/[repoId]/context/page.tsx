import { ProjectContextView } from "./_components/ProjectContextView";

/* Route: /repos/:repoId/context (M5 Project Context). Thin server entry — the
   read-only document browser lives in _components/. */
export default function ProjectContextPage() {
  return <ProjectContextView />;
}
