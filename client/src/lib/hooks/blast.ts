/* hooks/blast.ts — React Query hooks for the M4 blast radius
   (specs/M4-blast-radius.md): read a PR's map and resync the index it comes from. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { repoIntelKeys, type RepoIntelState } from "./repo-intel";
import type { BlastRadiusResponse } from "@devdigest/shared";

/* Query keys for the blast domain (L6). */
export const blastKeys = {
  detail: (prId: string | null | undefined) => ["pr-blast", prId] as const,
};

/** What depends on the symbols the PR changes, read from the stored index. */
export function useBlastRadius(prId: string | null | undefined) {
  return useQuery({
    queryKey: blastKeys.detail(prId),
    queryFn: () => api.get<BlastRadiusResponse>(`/pulls/${prId}/blast`),
    enabled: !!prId,
  });
}

const RESYNC_POLL_MS = 2_000;
const RESYNC_TIMEOUT_MS = 60_000;

/** Resync the repo's index, then refetch the PR's map. The POST only queues a job; the index
   state has no "running" status, so a moved `updatedAt` is the completion signal. Resolves to
   whether it moved in time. A sync that fails on the server never moves it. */
export function useBlastResync(repoId: string, prId: string) {
  const qc = useQueryClient();
  const getState = () => api.get<RepoIntelState>(`/repos/${repoId}/index-state`);
  return useMutation({
    mutationFn: async (): Promise<{ updated: boolean }> => {
      const before = await getState();
      await api.post<{ status: string }>(`/repos/${repoId}/resync`);
      const deadline = Date.now() + RESYNC_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, RESYNC_POLL_MS));
        // The job is queued already, so one failed poll is not a failed resync.
        const state = await getState().catch(() => null);
        if (state && state.updatedAt !== before.updatedAt) {
          qc.setQueryData(repoIntelKeys.state(repoId), state);
          return { updated: true };
        }
      }
      return { updated: false };
    },
    // Returned, so the mutation stays pending until the new map is there.
    onSuccess: () => qc.invalidateQueries({ queryKey: blastKeys.detail(prId) }),
  });
}
