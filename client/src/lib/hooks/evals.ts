/* hooks/evals.ts — React Query hooks for the M6 eval pipeline (SPEC-03):
   turn a finding into an eval case, the agent's dataset (cases + expectations),
   eval runs and the workspace dashboard. Run queries poll every 5 s while a
   listed run is queued or running (AC-29). */
"use client";

import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { anyActive, isActive, EVAL_POLL_MS } from "../evals";
import type {
  EvalCaseDetail,
  EvalCaseFromFindingInput,
  EvalCaseList,
  EvalCaseSaveResult,
  EvalCaseTarget,
  EvalExpectationPatch,
  EvalRun,
  EvalRunDetail,
} from "@devdigest/shared";

/** Recent runs shown on the Eval Dashboard (AC-31). */
const RECENT_RUNS_LIMIT = 20;

/* Query keys for the evals domain (L6). */
export const evalKeys = {
  targetAll: ["eval-case-target"] as const,
  target: (findingId: string | null | undefined) => ["eval-case-target", findingId] as const,
  casesAll: ["eval-cases"] as const,
  cases: (agentId: string | null | undefined) => ["eval-cases", agentId] as const,
  caseAll: ["eval-case"] as const,
  case: (id: string | null | undefined) => ["eval-case", id] as const,
  runsAll: ["eval-runs"] as const,
  runs: (agentId: string | null | undefined) => ["eval-runs", agentId] as const,
  runAll: ["eval-run"] as const,
  run: (id: string | null | undefined) => ["eval-run", id] as const,
  recent: ["eval-runs-recent"] as const,
};

/** Every eval mutation refreshes the dataset, the run lists and the dashboard. */
function invalidateEvals(qc: QueryClient) {
  for (const queryKey of [
    evalKeys.targetAll,
    evalKeys.casesAll,
    evalKeys.caseAll,
    evalKeys.runsAll,
    evalKeys.runAll,
    evalKeys.recent,
  ]) {
    qc.invalidateQueries({ queryKey });
  }
}

// ---- Turn a finding into an eval case (AC-2 … AC-8a) ----

/** Read-only preview for the dialog: target case, suggested name, already-in (AC-2, AC-7). */
export function useEvalCaseTarget(findingId: string | null | undefined) {
  return useQuery({
    queryKey: evalKeys.target(findingId),
    queryFn: () => api.get<EvalCaseTarget>(`/findings/${findingId}/eval-case`),
    enabled: !!findingId,
  });
}

export function useSaveEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ findingId, input }: { findingId: string; input: EvalCaseFromFindingInput }) =>
      api.post<EvalCaseSaveResult>(`/findings/${findingId}/eval-case`, input),
    onSuccess: () => invalidateEvals(qc),
  });
}

// ---- The dataset (AC-9 … AC-12) ----

export function useEvalCases(agentId: string | null | undefined) {
  return useQuery({
    queryKey: evalKeys.cases(agentId),
    queryFn: () => api.get<EvalCaseList>(`/agents/${agentId}/eval-cases`),
    enabled: !!agentId,
  });
}

export function useEvalCase(id: string | null | undefined) {
  return useQuery({
    queryKey: evalKeys.case(id),
    queryFn: () => api.get<EvalCaseDetail>(`/eval-cases/${id}`),
    enabled: !!id,
  });
}

export function useRenameEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api.patch<EvalCaseDetail>(`/eval-cases/${id}`, { name }),
    onSuccess: () => invalidateEvals(qc),
  });
}

export function useDeleteEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/eval-cases/${id}`),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: evalKeys.case(id) });
      invalidateEvals(qc);
    },
  });
}

export function usePatchExpectation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: EvalExpectationPatch }) =>
      api.patch<unknown>(`/eval-expectations/${id}`, patch),
    onSuccess: () => invalidateEvals(qc),
  });
}

export function useConfirmExpectation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<unknown>(`/eval-expectations/${id}/confirm`),
    onSuccess: () => invalidateEvals(qc),
  });
}

export function useDeleteExpectation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/eval-expectations/${id}`),
    onSuccess: () => invalidateEvals(qc),
  });
}

// ---- Runs (AC-13, AC-19, AC-27 … AC-31) ----

export function useStartEvalRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => api.post<EvalRun>(`/agents/${agentId}/eval-runs`),
    onSuccess: () => invalidateEvals(qc),
  });
}

/** An agent's run history, newest first; polled while a run is in progress. */
export function useEvalRuns(agentId: string | null | undefined) {
  return useQuery({
    queryKey: evalKeys.runs(agentId),
    queryFn: () => api.get<EvalRun[]>(`/agents/${agentId}/eval-runs`),
    enabled: !!agentId,
    refetchInterval: (query) => (anyActive(query.state.data) ? EVAL_POLL_MS : false),
  });
}

export function useEvalRun(id: string | null | undefined) {
  return useQuery({
    queryKey: evalKeys.run(id),
    queryFn: () => api.get<EvalRunDetail>(`/eval-runs/${id}`),
    enabled: !!id,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && isActive(status) ? EVAL_POLL_MS : false;
    },
  });
}

/** The workspace's 20 most recent runs across agents (Eval Dashboard). */
export function useRecentEvalRuns() {
  return useQuery({
    queryKey: evalKeys.recent,
    queryFn: () => api.get<EvalRun[]>(`/eval-runs?limit=${RECENT_RUNS_LIMIT}`),
    refetchInterval: (query) => (anyActive(query.state.data) ? EVAL_POLL_MS : false),
  });
}
