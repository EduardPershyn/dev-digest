import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { BlastRadiusResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import type { Container } from '../../platform/container.js';
import { BlastService } from './service.js';

/**
 * blast module (M4, specs/M4-blast-radius.md).
 *   GET /pulls/:id/blast → BlastRadiusResponse: callers, endpoints and crons that depend on the
 *                          symbols the PR changes, read from the stored index. No model call.
 */

/** Module wiring — the only place the blast module turns the Container into ports. */
export function buildBlastService(c: Container): BlastService {
  return new BlastService({ source: c.reviewRepo, index: c.repoIntel });
}

export default async function blastRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = buildBlastService(container);

  app.get(
    '/pulls/:id/blast',
    { schema: { params: IdParams, response: { 200: BlastRadiusResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.forPull(workspaceId, req.params.id, req.log);
    },
  );
}
