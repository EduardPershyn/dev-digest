/** M4 — BlastService over in-memory fakes (specs/M4-blast-radius.md). */
import { describe, expect, it } from 'vitest';
import { BlastRadiusResponse } from '@devdigest/shared';
import { BlastService } from '../src/modules/blast/service.js';
import type { BlastSource } from '../src/modules/blast/ports.js';
import { NotFoundError } from '../src/platform/errors.js';
import type { PrFileRecord, PullRecord } from '../src/modules/_shared/records.js';
import type { BlastResult, DegradedReason } from '../src/modules/repo-intel/types.js';

const WS = 'ws-1';
const PR = 'pr-1';
const REPO = 'repo-1';
const SHA = 'b'.repeat(40);

function fakeSource(paths: string[]): BlastSource {
  const pull = { id: PR, workspaceId: WS, repoId: REPO } as PullRecord;
  return {
    getPull: async (ws, id) => (ws === WS && id === PR ? pull : undefined),
    getPrFiles: async () =>
      paths.map((path): PrFileRecord => ({
        id: path,
        prId: PR,
        path,
        additions: 1,
        deletions: 0,
        patch: null,
      })),
  };
}

const RESULT: BlastResult = {
  changedSymbols: [{ name: 'helper', file: 'src/helper.ts', kind: 'function' }],
  callers: [
    { viaSymbol: 'helper', file: 'src/a.ts', symbol: 'a', line: 3, rank: 2 },
    // Declaring file: dropped from the map, so not counted in the log either.
    { viaSymbol: 'helper', file: 'src/helper.ts', symbol: 'x', line: 9, rank: 1 },
  ],
  impactedEndpoints: [],
  factsByFile: {},
  source: 'index',
  indexedSha: SHA,
  degraded: false,
};

function setup(paths: string[], result: BlastResult = RESULT) {
  const calls: Array<[string, string[]]> = [];
  const lines: unknown[] = [];
  const service = new BlastService({
    source: fakeSource(paths),
    index: {
      getBlastRadius: async (repoId, files) => {
        calls.push([repoId, files]);
        return result;
      },
    },
  });
  return { calls, lines, run: (ws = WS, pr = PR) =>
    service.forPull(ws, pr, { info: (obj) => void lines.push(obj) }) };
}

describe('BlastService.forPull', () => {
  it('reads the index once with the PR files and returns a contract-valid map', async () => {
    const { calls, run } = setup(['src/helper.ts', 'README.md']);
    const res = await run();
    expect(calls).toEqual([[REPO, ['src/helper.ts', 'README.md']]]);
    expect(BlastRadiusResponse.parse(res)).toEqual(res);
    expect(res).toMatchObject({
      degraded: false,
      reason: null,
      indexed_sha: SHA,
      changed_files: 2,
      summary: '1 changed symbol · 1 caller · 0 endpoints · 0 crons',
    });
  });

  it('writes one log line that names the source', async () => {
    const { lines, run } = setup(['src/helper.ts']);
    await run();
    expect(lines).toEqual([
      {
        prId: PR,
        files: 1,
        symbols: 1,
        callers: 1,
        source: 'index',
        degraded: false,
        reason: null,
        indexedSha: SHA,
        ms: expect.any(Number),
      },
    ]);
  });

  it.each<DegradedReason>(['flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data'])(
    'keeps degraded and reason %s',
    async (reason) => {
      const { lines, run } = setup(['src/helper.ts'], {
        ...RESULT,
        source: 'fallback',
        indexedSha: undefined,
        degraded: true,
        reason,
      });
      const res = await run();
      expect(BlastRadiusResponse.parse(res)).toMatchObject({
        degraded: true,
        reason,
        indexed_sha: null,
      });
      expect(lines).toEqual([
        expect.objectContaining({ source: 'fallback', degraded: true, reason }),
      ]);
    },
  );

  it('without stored files: facade not called, empty map, not degraded, summary says so', async () => {
    const { calls, lines, run } = setup([]);
    const res = await run();
    expect(calls).toEqual([]);
    expect(BlastRadiusResponse.parse(res)).toEqual({
      changed_symbols: [],
      downstream: [],
      summary: 'No changed files are stored for this pull request yet',
      degraded: false,
      reason: null,
      indexed_sha: null,
      changed_files: 0,
    });
    expect(lines).toEqual([expect.objectContaining({ files: 0, source: null })]);
  });

  it('unknown PR or another workspace: NotFoundError, no facade call, no log line', async () => {
    const { calls, lines, run } = setup(['src/helper.ts']);
    await expect(run(WS, 'nope')).rejects.toBeInstanceOf(NotFoundError);
    await expect(run('other-ws', PR)).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toEqual([]);
    expect(lines).toEqual([]);
  });
});
