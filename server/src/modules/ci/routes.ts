import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AgentCi, CiExport, CiExportInput, CiRunList } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import type { Container } from '../../platform/container.js';
import { CiRepository } from './repository.js';
import { CiExportService, CiIngestService, DEFAULT_RUNS_LIMIT } from './service.js';

/**
 * ci module (SPEC-04, specs/export-to-ci.md). Every route is workspace-scoped.
 *   POST /agents/:id/export-ci → CiExport | 404 | 409 | 422 | 502 | 503
 *   GET  /agents/:id/ci        → AgentCi (after ingesting the agent's new CI runs) | 404
 *   GET  /ci/runs?limit=       → CiRunList (after ingesting every new CI run; limit ≤ 100, default 50)
 * The GETs call GitHub (R22); a GitHub failure becomes `degraded`, never an error (AC-32).
 */

const RunsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_RUNS_LIMIT),
});

export interface CiServices {
  exportService: CiExportService;
  ingestService: CiIngestService;
}

/** Module wiring: the CI services built from the container's ports. */
export function buildCiServices(c: Container): CiServices {
  const store = new CiRepository(c.db);
  return {
    exportService: new CiExportService({
      store,
      skills: c.skillsRepo,
      github: () => c.github(),
      runner: c.ciRunnerBundle,
      archive: c.ciArchive,
    }),
    ingestService: new CiIngestService({ store, github: () => c.github(), archive: c.ciArchive }),
  };
}

export default async function ciRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const { exportService, ingestService } = buildCiServices(container);

  // Preview (no write), Download ZIP, or Open a PR on devdigest/ci (AC-4 – AC-21).
  app.post(
    '/agents/:id/export-ci',
    { schema: { params: IdParams, body: CiExportInput, response: { 200: CiExport } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return exportService.export(workspaceId, req.params.id, req.body);
    },
  );

  // The agent's CI tab: installations, run history, degraded reason (AC-22 – AC-25, AC-32).
  app.get('/agents/:id/ci', { schema: { params: IdParams, response: { 200: AgentCi } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return ingestService.agentCi(workspaceId, req.params.id);
  });

  // The CI Runs page (AC-26 – AC-32).
  app.get('/ci/runs', { schema: { querystring: RunsQuery, response: { 200: CiRunList } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return ingestService.listRuns(workspaceId, req.query.limit);
  });
}
