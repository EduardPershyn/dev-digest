import { TABS } from "../AgentEditor/constants";

/** The editor tab for a `?tab=` value: any key in `TABS`, otherwise `config`. */
export function resolveEditorTab(requested: string | null): string {
  return requested && TABS.some((tb) => tb.key === requested) ? requested : "config";
}
