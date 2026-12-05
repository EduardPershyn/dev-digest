/* hooks/brief.ts — React Query hooks for the M5 PR Brief (specs/M5-pr-brief.md):
   read a PR's stored brief (no model call) and generate a new one (one model call). */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { PrBriefResponse } from "@devdigest/shared";

/* Query keys for the brief domain (L6). */
export const briefKeys = {
  detail: (prId: string | null | undefined) => ["pr-brief", prId] as const,
};

/** The stored brief of a PR (`{ brief: null }` until one is generated) and its `stale` flag. */
export function usePrBrief(prId: string | null | undefined) {
  return useQuery({
    queryKey: briefKeys.detail(prId),
    queryFn: () => api.get<PrBriefResponse>(`/pulls/${prId}/brief`),
    enabled: !!prId,
  });
}

/** Generate (or regenerate) the brief now. On success the response replaces the cached one;
   on failure the server stored nothing, so the cached brief stays as it is. */
export function useGenerateBrief(prId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrBriefResponse>(`/pulls/${prId}/brief`),
    onSuccess: (res) => {
      qc.setQueryData<PrBriefResponse>(briefKeys.detail(prId), res);
    },
  });
}
