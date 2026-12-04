import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ContextAttachmentsInput } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

/**
 * M5 — Project Context (specs/M5-project-context.md).
 *   GET /repos/:id/context                  → ContextDocList (discovered docs + used_by)
 *   GET /repos/:id/context/doc?path=        → ContextDocText (listed docs only; 404 otherwise)
 *   GET /agents/:id/context?repo_id=        → ContextAttachments
 *   PUT /agents/:id/context                 → replace the ordered paths (ContextAttachmentsInput)
 *   GET /skills/:id/context?repo_id=        → ContextAttachments
 *   PUT /skills/:id/context                 → same, for a skill
 */

const DocQuery = z.object({ path: z.string().min(1).max(1024) });
const RepoQuery = z.object({ repo_id: z.string().uuid() });

export default async function contextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  // ONE shared instance (token cache), also the reviews' ProjectContextProvider.
  const service = () => container.contextService;

  app.get('/repos/:id/context', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service().list(workspaceId, req.params.id);
  });

  app.get(
    '/repos/:id/context/doc',
    { schema: { params: IdParams, querystring: DocQuery } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service().read(workspaceId, req.params.id, req.query.path);
    },
  );

  for (const kind of ['agent', 'skill'] as const) {
    const base = kind === 'agent' ? '/agents/:id/context' : '/skills/:id/context';

    app.get(base, { schema: { params: IdParams, querystring: RepoQuery } }, async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service().getAttachments(workspaceId, { kind, id: req.params.id }, req.query.repo_id);
    });

    app.put(
      base,
      { schema: { params: IdParams, body: ContextAttachmentsInput } },
      async (req) => {
        const { workspaceId } = await getContext(container, req);
        return service().save(
          workspaceId,
          { kind, id: req.params.id },
          req.body.repo_id,
          req.body.paths,
        );
      },
    );
  }
}
