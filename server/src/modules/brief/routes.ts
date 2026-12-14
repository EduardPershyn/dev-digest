import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrBriefResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import type { Container } from '../../platform/container.js';
import { loadPromptTemplate } from '../../platform/prompts.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { SYSTEM_PROMPT_TEMPLATE } from './constants.js';
import { BriefRepository } from './repository.js';
import { BriefService } from './service.js';

/**
 * brief module (M5, specs/M5-pr-brief.md).
 *   GET  /pulls/:id/brief → { brief: PrBrief | null, stale } — one DB read, no model call
 *   POST /pulls/:id/brief → ONE `risk_brief` model call over already-computed facts; stored
 */

/** Module wiring — ONE service per app, so concurrent POSTs share its in-flight map. */
export function buildBriefService(c: Container): BriefService {
  return new BriefService({
    store: new BriefRepository(c.db),
    intent: c.intentService,
    blast: c.blastService,
    docs: c.contextService,
    model: {
      resolve: async (workspaceId) => {
        const choice = await resolveFeatureModel(c.settingsRepo, workspaceId, 'risk_brief');
        return { llm: await c.llm(choice.provider), provider: choice.provider, model: choice.model };
      },
    },
    tokens: c.tokenizer,
    systemPrompt: () => loadPromptTemplate(SYSTEM_PROMPT_TEMPLATE),
  });
}

export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = buildBriefService(container);

  app.get(
    '/pulls/:id/brief',
    { schema: { params: IdParams, response: { 200: PrBriefResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.get(workspaceId, req.params.id);
    },
  );

  // Tight per-route limit: each call is a paid model call (NFR-5).
  app.post(
    '/pulls/:id/brief',
    {
      schema: { params: IdParams, response: { 200: PrBriefResponse } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.generate(workspaceId, req.params.id, req.log);
    },
  );
}
