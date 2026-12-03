/**
 * M4 drift guard: the JSON fixtures the `mcp` package is tested with must be valid API
 * responses. `mcp` parses the same files with its own (zod 4) schemas. Comparing the
 * parsed value with the file also fails when a contract drops or renames a field.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  Agent,
  BlastRadiusResponse,
  ConventionList,
  PrMeta,
  Repo,
  ReviewRunResponse,
  RunResult,
  RunSummary,
} from '@devdigest/shared';

const DIR = fileURLToPath(new URL('../../mcp/test/fixtures/', import.meta.url));

const CONTRACTS: Record<string, z.ZodTypeAny> = {
  'agents.json': z.array(Agent),
  'repos.json': z.array(Repo),
  'pull.json': PrMeta,
  'sync.json': z.object({ pull: PrMeta, synced: z.boolean() }),
  'started-runs.json': ReviewRunResponse,
  'runs.json': z.array(RunSummary),
  'run-result.json': RunResult,
  'blast.json': BlastRadiusResponse,
  'conventions.json': ConventionList,
};

describe('mcp fixtures match @devdigest/shared', () => {
  it('covers every fixture file', () => {
    expect(readdirSync(DIR).sort()).toEqual(Object.keys(CONTRACTS).sort());
  });

  it.each(Object.entries(CONTRACTS))('%s', (file, contract) => {
    const json: unknown = JSON.parse(readFileSync(DIR + file, 'utf8'));
    expect(contract.parse(json)).toEqual(json);
  });
});
