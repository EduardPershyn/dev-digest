import type { BlastRadiusResponse } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import type { BlastResult } from '../repo-intel/types.js';
import { countCallers, emptyBlastRadius, toBlastRadius } from './helpers.js';
import type { BlastIndex, BlastLogger, BlastSource } from './ports.js';

export interface BlastServiceDeps {
  source: BlastSource;
  index: BlastIndex;
}

/** M4 — Blast Radius use case: one read of the stored index, no model call. */
export class BlastService {
  constructor(private readonly deps: BlastServiceDeps) {}

  async forPull(workspaceId: string, prId: string, log: BlastLogger): Promise<BlastRadiusResponse> {
    const startedAt = Date.now();
    const pull = await this.deps.source.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const files = await this.deps.source.getPrFiles(prId);
    // Without stored files there is nothing to look up; the index says nothing about this PR.
    const result: BlastResult | null =
      files.length > 0
        ? await this.deps.index.getBlastRadius(
            pull.repoId,
            files.map((f) => f.path),
          )
        : null;

    const response: BlastRadiusResponse = {
      ...(result ? toBlastRadius(result) : emptyBlastRadius()),
      degraded: result?.degraded ?? false,
      reason: result?.reason ?? null,
      indexed_sha: result?.indexedSha ?? null,
      changed_files: files.length,
    };
    log.info(
      {
        prId,
        files: files.length,
        symbols: response.changed_symbols.length,
        callers: countCallers(response.downstream),
        source: result?.source ?? null,
        degraded: response.degraded,
        reason: response.reason,
        indexedSha: response.indexed_sha,
        ms: Date.now() - startedAt,
      },
      'blast radius',
    );
    return response;
  }
}
