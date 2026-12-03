/** M4 — `toBlastRadius`: flat facade result → grouped map (specs/M4-blast-radius.md). */
import { describe, expect, it } from 'vitest';
import { BlastRadius } from '@devdigest/shared';
import { emptyBlastRadius, toBlastRadius } from '../src/modules/blast/helpers.js';
import type { BlastCallerRow, BlastResult } from '../src/modules/repo-intel/types.js';

function caller(viaSymbol: string, file: string, rank = 0, line = 1): BlastCallerRow {
  return { viaSymbol, file, symbol: `fn_${file}`, line, rank };
}

function result(over: Partial<BlastResult> = {}): BlastResult {
  return { changedSymbols: [], callers: [], impactedEndpoints: [], source: 'index', ...over };
}

const changed = (name: string, file = 'src/h.ts') => ({ name, file, kind: 'function' });

describe('toBlastRadius', () => {
  it('groups callers by changed symbol, in the order of the rank-sorted callers', () => {
    const map = toBlastRadius(
      result({
        changedSymbols: [changed('low'), changed('high'), changed('unused')],
        callers: [
          caller('high', 'src/a.ts', 9, 4),
          caller('low', 'src/b.ts', 5, 7),
          caller('high', 'src/c.ts', 1, 2),
        ],
      }),
    );
    expect(() => BlastRadius.parse(map)).not.toThrow();
    expect(map.downstream).toEqual([
      {
        symbol: 'high',
        callers: [
          { name: 'fn_src/a.ts', file: 'src/a.ts', line: 4 },
          { name: 'fn_src/c.ts', file: 'src/c.ts', line: 2 },
        ],
        endpoints_affected: [],
        crons_affected: [],
      },
      {
        symbol: 'low',
        callers: [{ name: 'fn_src/b.ts', file: 'src/b.ts', line: 7 }],
        endpoints_affected: [],
        crons_affected: [],
      },
    ]);
    // A symbol without callers is a changed symbol, not a group.
    expect(map.changed_symbols.map((s) => s.name)).toEqual(['low', 'high', 'unused']);
  });

  it('takes endpoints and crons from the facts of the group’s own caller files, deduplicated', () => {
    const map = toBlastRadius(
      result({
        changedSymbols: [changed('a'), changed('b')],
        callers: [
          caller('a', 'src/r1.ts'),
          caller('a', 'src/r2.ts'),
          caller('b', 'src/r3.ts'),
        ],
        factsByFile: {
          'src/r1.ts': { endpoints: ['GET /x', 'GET /y'], crons: ['0 * * * *'] },
          'src/r2.ts': { endpoints: ['GET /x'], crons: ['0 * * * *'] },
          'src/r3.ts': { endpoints: ['POST /z'], crons: [] },
        },
        impactedEndpoints: ['GET /other'],
      }),
    );
    expect(map.downstream[0]).toMatchObject({
      endpoints_affected: ['GET /x', 'GET /y'],
      crons_affected: ['0 * * * *'],
    });
    expect(map.downstream[1]).toMatchObject({
      endpoints_affected: ['POST /z'],
      crons_affected: [],
    });
  });

  it('drops a caller in the file that declares the symbol, and then an empty group', () => {
    const map = toBlastRadius(
      result({
        changedSymbols: [changed('a', 'src/a.ts'), changed('b', 'src/b.ts')],
        callers: [
          caller('a', 'src/a.ts'),
          caller('a', 'src/b.ts'),
          caller('b', 'src/b.ts'),
        ],
        factsByFile: { 'src/a.ts': { endpoints: ['GET /own'], crons: [] } },
      }),
    );
    expect(map.downstream.map((d) => [d.symbol, d.callers.map((c) => c.file)])).toEqual([
      ['a', ['src/b.ts']],
    ]);
    expect(map.downstream[0]!.endpoints_affected).toEqual([]);
  });

  it.each([
    'src/a.test.ts',
    'src/a.it.test.ts',
    'src/a.spec.ts',
    'server/test/x.ts',
    'src/__tests__/x.ts',
    'e2e/run.ts',
  ])('lists test file %s as a caller but takes no endpoints or crons from it', (file) => {
    const map = toBlastRadius(
      result({
        changedSymbols: [changed('a')],
        callers: [caller('a', file), caller('a', 'src/contest.ts')],
        factsByFile: {
          [file]: { endpoints: ['GET /fake'], crons: ['* * * * *'] },
          'src/contest.ts': { endpoints: ['GET /real'], crons: [] },
        },
      }),
    );
    expect(map.downstream[0]!.callers.map((c) => c.file)).toEqual([file, 'src/contest.ts']);
    expect(map.downstream[0]).toMatchObject({
      endpoints_affected: ['GET /real'],
      crons_affected: [],
    });
  });

  it('works without factsByFile', () => {
    const map = toBlastRadius(
      result({ changedSymbols: [changed('a')], callers: [caller('a', 'src/x.ts')] }),
    );
    expect(map.downstream[0]).toMatchObject({ endpoints_affected: [], crons_affected: [] });
  });

  it('summary: plural counts; endpoints and crons are distinct over all groups', () => {
    const map = toBlastRadius(
      result({
        changedSymbols: [changed('a'), changed('b')],
        callers: [
          caller('a', 'src/r1.ts'),
          caller('b', 'src/r1.ts'),
          caller('b', 'src/r2.ts'),
        ],
        factsByFile: {
          'src/r1.ts': { endpoints: ['GET /x', 'GET /y'], crons: ['0 * * * *'] },
          'src/r2.ts': { endpoints: ['GET /z'], crons: [] },
        },
      }),
    );
    expect(map.summary).toBe('2 changed symbols · 3 callers · 3 endpoints · 1 cron');
  });

  it('summary: singular and zero counts', () => {
    const one = toBlastRadius(
      result({
        changedSymbols: [changed('a')],
        callers: [caller('a', 'src/r1.ts')],
        factsByFile: { 'src/r1.ts': { endpoints: ['GET /x'], crons: ['a', 'b'] } },
      }),
    );
    expect(one.summary).toBe('1 changed symbol · 1 caller · 1 endpoint · 2 crons');
    expect(toBlastRadius(result()).summary).toBe(
      '0 changed symbols · 0 callers · 0 endpoints · 0 crons',
    );
  });

  it('emptyBlastRadius says that no files are stored', () => {
    expect(emptyBlastRadius()).toEqual({
      changed_symbols: [],
      downstream: [],
      summary: 'No changed files are stored for this pull request yet',
    });
  });
});
