import { z } from 'zod';

/**
 * M5 — Project Context (specs/M5-project-context.md).
 *
 * Markdown documents discovered in a repository's clone, attached by hand to
 * agents and skills per repository, and added whole to the review prompt.
 * Attachments store paths only, never text. Imports only `zod` (no cycles).
 */

export const ContextDocType = z.enum(['specs', 'docs', 'insights']);
export type ContextDocType = z.infer<typeof ContextDocType>;

/** One discovered document. `name` = basename, `folder` = dirname (`''` at the root). */
export const ContextDoc = z.object({
  path: z.string(),
  name: z.string(),
  folder: z.string(),
  type: ContextDocType,
  tokens: z.number().int(),
  size: z.number().int(),
});
export type ContextDoc = z.infer<typeof ContextDoc>;

const ContextOwnerRef = z.object({ id: z.string(), name: z.string() });

/** A document plus who has it attached for this repository. */
export const ContextDocListItem = ContextDoc.extend({
  used_by: z.object({
    agents: z.array(ContextOwnerRef),
    skills: z.array(ContextOwnerRef),
  }),
});
export type ContextDocListItem = z.infer<typeof ContextDocListItem>;

/** `GET /repos/:id/context`. `cloned: false` → no list (not-cloned state). */
export const ContextDocList = z.object({
  cloned: z.boolean(),
  roots: z.array(z.string()),
  truncated: z.boolean(),
  docs: z.array(ContextDocListItem),
});
export type ContextDocList = z.infer<typeof ContextDocList>;

/** `GET /repos/:id/context/doc?path=` — one document with its current text. */
export const ContextDocText = ContextDoc.extend({ text: z.string() });
export type ContextDocText = z.infer<typeof ContextDocText>;

/** Upper bound on listed documents and on attached paths per owner and repository. */
export const MAX_CONTEXT_DOCS = 500;

/** `PUT /agents/:id/context`, `PUT /skills/:id/context` — the whole ordered list. */
export const ContextAttachmentsInput = z.object({
  repo_id: z.string().uuid(),
  paths: z
    .array(z.string().min(1).max(1024))
    .max(MAX_CONTEXT_DOCS)
    .refine((paths) => new Set(paths).size === paths.length, {
      message: 'paths must be unique',
    }),
});
export type ContextAttachmentsInput = z.infer<typeof ContextAttachmentsInput>;

export const ContextAttachments = z.object({
  repo_id: z.string(),
  paths: z.array(z.string()),
});
export type ContextAttachments = z.infer<typeof ContextAttachments>;

/**
 * One resolved project-context document of a run, as recorded in the trace.
 * `source` is `'agent'` or the skill's name. `text` is the document's whole
 * `<untrusted source="…">…</untrusted>` block exactly as it appears in the user
 * message; null for `missing`.
 */
export const ProjectContextEntry = z.object({
  path: z.string(),
  type: ContextDocType,
  source: z.string(),
  tokens: z.number().int(),
  status: z.enum(['included', 'missing']),
  text: z.string().nullish(),
});
export type ProjectContextEntry = z.infer<typeof ProjectContextEntry>;
