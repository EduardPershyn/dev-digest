/* hooks/multi-agent.ts — React Query hooks for the multi-agent review (SPEC-04): the results
   read of one multi-agent run (polled every 2 s while an agent is running) and the per-agent
   time / cost estimates. Starting a run is `useRunReview` in ./reviews. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { anyRunning, MULTI_AGENT_POLL_MS } from "../multi-agent";
import type { MultiAgentRun, RunEstimates } from "@devdigest/shared";

/* Query keys for the multi-agent domain (L6). */
export const multiAgentKeys = {
  all: ["multi-agent"] as const,
  run: (id: string | null | undefined) => ["multi-agent", "run", id] as const,
  estimates: ["multi-agent", "estimates"] as const,
};

/** One multi-agent run: its agents with their findings, and the finding groups (AC-18).
   Refetches every 2 s while any agent is running and stops once all are final (AC-20). A failed
   refetch keeps the last data (TanStack default). */
export function useMultiAgentRun(id: string | null | undefined) {
  return useQuery({
    queryKey: multiAgentKeys.run(id),
    queryFn: () => api.get<MultiAgentRun>(`/multi-agent/runs/${id}`),
    enabled: !!id,
    // A 404 is final (unknown run or another workspace's, AC-19): show not-found at once.
    retry: (failures, err) => !(err instanceof ApiError && err.status === 404) && failures < 1,
    refetchInterval: (query) => (anyRunning(query.state.data) ? MULTI_AGENT_POLL_MS : false),
  });
}

/** Mean duration / cost of each agent's done runs with its current model (AC-7). */
export function useRunEstimates() {
  return useQuery({
    queryKey: multiAgentKeys.estimates,
    queryFn: () => api.get<RunEstimates>("/multi-agent/estimates"),
  });
}
