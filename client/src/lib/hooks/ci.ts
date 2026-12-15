/* hooks/ci.ts — React Query hooks for Export to CI + CI Runs (SPEC-04): the
   wizard's preview and install calls, an agent's CI data and the workspace's CI
   runs. Each GET makes the server ask GitHub for new runs, so they stay fresh for
   a minute and never refetch on window focus; a Refresh button calls `refetch`. */
"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { AgentCi, CiExport, CiExportInputBody, CiRunList } from "@devdigest/shared";

/** How long CI data stays fresh: every fetch calls GitHub (NFR-2). */
const CI_STALE_MS = 60_000;

/* Query keys for the CI domain (L6). */
export const ciKeys = {
  agentAll: ["agent-ci"] as const,
  agent: (agentId: string | null | undefined) => ["agent-ci", agentId] as const,
  runsAll: ["ci-runs"] as const,
  runs: (limit?: number) => ["ci-runs", limit ?? null] as const,
};

export interface CiExportVars {
  agentId: string;
  input: CiExportInputBody;
}

function exportCi({ agentId, input }: CiExportVars) {
  return api.post<CiExport>(`/agents/${agentId}/export-ci`, input);
}

/** Preview the bundle: no GitHub write, nothing recorded (AC-4). */
export function useCiPreview() {
  return useMutation({
    mutationFn: ({ agentId, input }: CiExportVars) =>
      exportCi({ agentId, input: { ...input, action: "preview" } }),
  });
}

/** Install: open a PR or build the ZIP (AC-17, AC-19); refreshes the agent's CI data and the runs. */
export function useCiInstall() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: exportCi,
    onSuccess: (_data, { agentId }) => {
      qc.invalidateQueries({ queryKey: ciKeys.agent(agentId) });
      qc.invalidateQueries({ queryKey: ciKeys.runsAll });
    },
  });
}

/** The agent's installations, its CI runs and the `degraded` reason (AC-22, AC-23, AC-32). */
export function useAgentCi(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ciKeys.agent(agentId),
    queryFn: () => api.get<AgentCi>(`/agents/${agentId}/ci`),
    enabled: !!agentId,
    staleTime: CI_STALE_MS,
    refetchOnWindowFocus: false,
  });
}

/** Every CI run of the workspace, newest first (AC-26, AC-32). */
export function useCiRuns(limit?: number) {
  return useQuery({
    queryKey: ciKeys.runs(limit),
    queryFn: () => api.get<CiRunList>(limit ? `/ci/runs?limit=${limit}` : "/ci/runs"),
    staleTime: CI_STALE_MS,
    refetchOnWindowFocus: false,
  });
}
