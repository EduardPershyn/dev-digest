import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  EvalCaseDetail,
  EvalCaseFromFindingInput,
  EvalCaseList,
  EvalCasePatch,
  EvalCaseSaveResult,
  EvalCaseTarget,
  EvalExpectation,
  EvalExpectationPatch,
  EvalRun,
  EvalRunDetail,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import type { WarnLogger } from '../_shared/ports.js';
import { IdParams } from '../_shared/schemas.js';
import type { Container } from '../../platform/container.js';
import { RECENT_RUNS_LIMIT } from './constants.js';
import { EvalRunExecutor } from './eval-executor.js';
import { EvalCaseRepository, EvalRunRepository, EvalSourceRepository } from './repository.js';
import { EvalService } from './service.js';

/**
 * evals module (M6, specs/M6-eval-pipeline.md). Every route is workspace-scoped (NFR-5).
 *   GET    /findings/:id/eval-case      → EvalCaseTarget (dialog preview, saves nothing)
 *   POST   /findings/:id/eval-case      → 201 EvalCaseSaveResult | 404 | 409 | 413 | 422
 *   GET    /agents/:id/eval-cases       → EvalCaseList
 *   GET    /eval-cases/:id              → EvalCaseDetail
 *   PATCH  /eval-cases/:id              → EvalCaseDetail (rename)
 *   DELETE /eval-cases/:id              → 204
 *   PATCH  /eval-expectations/:id       → EvalExpectation
 *   POST   /eval-expectations/:id/confirm → EvalExpectation
 *   DELETE /eval-expectations/:id       → 204
 *   POST   /agents/:id/eval-runs        → 202 EvalRun (queued; runs in the background) | 409 | 422
 *   GET    /agents/:id/eval-runs        → EvalRun[] newest first
 *   GET    /eval-runs/:id               → EvalRunDetail
 *   GET    /eval-runs?limit=            → EvalRun[] of the workspace, newest first (≤ 20)
 */

const RecentRunsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(RECENT_RUNS_LIMIT).optional(),
});

/** Module wiring — one service per app; `log` receives background-run warnings. */
export function buildEvalService(c: Container, log?: WarnLogger): EvalService {
  const runs = new EvalRunRepository(c.db);
  return new EvalService({
    cases: new EvalCaseRepository(c.db),
    sources: new EvalSourceRepository(c.db),
    git: c.git,
    runs,
    skills: c.skillsRepo,
    executor: new EvalRunExecutor({ runs, llm: (provider) => c.llm(provider), ...(log ? { log } : {}) }),
    ...(log ? { log } : {}),
  });
}

export default async function evalsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = buildEvalService(container, app.log);

  // ---- Turn a finding into an eval case -----------------------------------
  app.get(
    '/findings/:id/eval-case',
    { schema: { params: IdParams, response: { 200: EvalCaseTarget } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.previewFromFinding(workspaceId, req.params.id);
    },
  );

  app.post(
    '/findings/:id/eval-case',
    {
      schema: { params: IdParams, body: EvalCaseFromFindingInput, response: { 201: EvalCaseSaveResult } },
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const result = await service.saveFromFinding(workspaceId, req.params.id, req.body);
      reply.status(201);
      return result;
    },
  );

  // ---- Dataset --------------------------------------------------------------
  app.get(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, response: { 200: EvalCaseList } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.listCases(workspaceId, req.params.id);
    },
  );

  app.get(
    '/eval-cases/:id',
    { schema: { params: IdParams, response: { 200: EvalCaseDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getCase(workspaceId, req.params.id);
    },
  );

  app.patch(
    '/eval-cases/:id',
    { schema: { params: IdParams, body: EvalCasePatch, response: { 200: EvalCaseDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.renameCase(workspaceId, req.params.id, req.body.name);
    },
  );

  app.delete('/eval-cases/:id', { schema: { params: IdParams } }, async (req, reply) => {
    const { workspaceId } = await getContext(container, req);
    await service.deleteCase(workspaceId, req.params.id);
    return reply.status(204).send();
  });

  app.patch(
    '/eval-expectations/:id',
    { schema: { params: IdParams, body: EvalExpectationPatch, response: { 200: EvalExpectation } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.patchExpectation(workspaceId, req.params.id, req.body);
    },
  );

  app.post(
    '/eval-expectations/:id/confirm',
    { schema: { params: IdParams, response: { 200: EvalExpectation } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.confirmExpectation(workspaceId, req.params.id);
    },
  );

  app.delete('/eval-expectations/:id', { schema: { params: IdParams } }, async (req, reply) => {
    const { workspaceId } = await getContext(container, req);
    await service.deleteExpectation(workspaceId, req.params.id);
    return reply.status(204).send();
  });

  // ---- Runs -------------------------------------------------------------------
  // Tight per-route limit: each run makes one paid model call per case.
  app.post(
    '/agents/:id/eval-runs',
    {
      schema: { params: IdParams, response: { 202: EvalRun } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const run = await service.startRun(workspaceId, req.params.id);
      reply.status(202);
      return run;
    },
  );

  app.get(
    '/agents/:id/eval-runs',
    { schema: { params: IdParams, response: { 200: z.array(EvalRun) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.listRuns(workspaceId, req.params.id);
    },
  );

  app.get(
    '/eval-runs/:id',
    { schema: { params: IdParams, response: { 200: EvalRunDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.getRun(workspaceId, req.params.id);
    },
  );

  app.get(
    '/eval-runs',
    { schema: { querystring: RecentRunsQuery, response: { 200: z.array(EvalRun) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.recentRuns(workspaceId, req.query.limit);
    },
  );
}
