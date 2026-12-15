import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { MultiAgentRun, RunEstimates } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import type { Container } from '../../platform/container.js';
import { MultiAgentRepository } from './repository.js';
import { MultiAgentService } from './service.js';

/**
 * multi-agent module (SPEC-04, specs/multi-agent-review.md). Runs are started by the reviews
 * module's `POST /pulls/:id/review`; this module only reads them.
 *   GET /multi-agent/runs/:id   → MultiAgentRun: the parent run's agent runs with their findings
 *                                 and the finding groups (computed on read). 404 outside the
 *                                 caller's workspace.
 *   GET /multi-agent/estimates  → RunEstimates: per agent, the mean duration / cost of its `done`
 *                                 runs with its current model.
 */

/** Module wiring — the only place the multi-agent module turns the Container into ports. */
export function buildMultiAgentService(c: Container): MultiAgentService {
  return new MultiAgentService({ store: new MultiAgentRepository(c.db) });
}

export default async function multiAgentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = buildMultiAgentService(container);

  app.get(
    '/multi-agent/runs/:id',
    { schema: { params: IdParams, response: { 200: MultiAgentRun } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getRun(workspaceId, req.params.id);
    },
  );

  app.get('/multi-agent/estimates', { schema: { response: { 200: RunEstimates } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.estimates(workspaceId);
  });
}
