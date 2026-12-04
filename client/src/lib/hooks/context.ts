/* hooks/context.ts — M5 Project Context (specs/M5-project-context.md): the
   repository's Markdown documents, one document's text, and the ordered paths an
   agent or skill has attached for a repository. Attachments are paths only. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { ContextAttachments, ContextAttachmentsInput, ContextDocList, ContextDocText } from "@devdigest/shared";

/** Who owns an attachment list: an agent or a skill. */
export type ContextOwnerKind = "agent" | "skill";

const OWNER_BASE: Record<ContextOwnerKind, string> = { agent: "/agents", skill: "/skills" };

/* Query keys for the project-context domain (L6). */
export const contextKeys = {
  files: (repoId: string | null | undefined) => ["context", repoId] as const,
  doc: (repoId: string | null | undefined, path: string | null | undefined) => ["context-doc", repoId, path] as const,
  owner: (kind: ContextOwnerKind, id: string | null | undefined, repoId: string | null | undefined) =>
    ["context-owner", kind, id, repoId] as const,
};

/** `GET /repos/:id/context` — the repository's discovered documents and who uses each. */
export function useContextDocs(repoId: string | null | undefined) {
  return useQuery({
    queryKey: contextKeys.files(repoId),
    queryFn: () => api.get<ContextDocList>(`/repos/${repoId}/context`),
    enabled: !!repoId,
  });
}

/** `GET /repos/:id/context/doc?path=` — one document's current text (for Preview). */
export function useContextDoc(repoId: string | null | undefined, path: string | null | undefined) {
  return useQuery({
    queryKey: contextKeys.doc(repoId, path),
    queryFn: () =>
      api.get<ContextDocText>(`/repos/${repoId}/context/doc?path=${encodeURIComponent(path ?? "")}`),
    enabled: !!repoId && !!path,
  });
}

/** `GET /agents/:id/context?repo_id=` or `GET /skills/:id/context?repo_id=` — the saved ordered paths. */
export function useOwnerContext(
  kind: ContextOwnerKind,
  id: string | null | undefined,
  repoId: string | null | undefined,
) {
  return useQuery({
    queryKey: contextKeys.owner(kind, id, repoId),
    queryFn: () =>
      api.get<ContextAttachments>(`${OWNER_BASE[kind]}/${id}/context?repo_id=${encodeURIComponent(repoId ?? "")}`),
    enabled: !!id && !!repoId,
  });
}

/**
 * `PUT /agents/:id/context` or `PUT /skills/:id/context` — replace the owner's
 * ordered paths for one repository (the whole list; the last save wins, EC-14).
 * Optimistic: the tab shows the new order at once and rolls back on error, so a
 * failed save keeps the previous selection. The repository's document list is
 * refetched because its "used by" names change.
 */
export function useSaveOwnerContext(
  kind: ContextOwnerKind,
  id: string | null | undefined,
  repoId: string | null | undefined,
) {
  const qc = useQueryClient();
  const key = contextKeys.owner(kind, id, repoId);
  return useMutation({
    mutationFn: (paths: string[]) => {
      const body: ContextAttachmentsInput = { repo_id: repoId ?? "", paths };
      return api.put<ContextAttachments>(`${OWNER_BASE[kind]}/${id}/context`, body);
    },
    onMutate: async (paths) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<ContextAttachments>(key);
      qc.setQueryData<ContextAttachments>(key, { repo_id: repoId ?? "", paths });
      return { previous };
    },
    onError: (_e, _paths, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
    },
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      qc.invalidateQueries({ queryKey: contextKeys.files(repoId) });
    },
  });
}
