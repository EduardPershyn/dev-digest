/**
 * M4 — the blast facade (`RepoIntelService.getBlastRadius`) over a fake store.
 * Spec: specs/M4-blast-radius.md (Design → Facade). No Postgres; the fallback
 * reads a temp-dir clone.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { RepoIntelService, type RepoIntelDeps } from '../src/modules/repo-intel/service.js';
import { MAX_CALLERS_PER_SYMBOL } from '../src/modules/repo-intel/constants.js';
import { astGrepSourceParser } from '../src/adapters/astgrep/source-parser.js';
import type { RepoIntelStore } from '../src/modules/repo-intel/ports.js';
import type {
  FullSymbolRow,
  IndexerFileFactsRow,
  IndexState,
  ResolvedCallerRow,
} from '../src/modules/repo-intel/types.js';

const REPO = 'repo-1';
const SHA = 'a'.repeat(40);

function state(over: Partial<IndexState> = {}): IndexState {
  return {
    repoId: REPO,
    status: 'full',
    filesIndexed: 10,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: SHA,
    indexerVersion: 2,
    updatedAt: new Date(0),
    ...over,
  };
}

function symbol(path: string, name: string, line = 1): FullSymbolRow {
  return { path, name, kind: 'function', line, endLine: line + 5, exported: true, signature: null };
}

interface FakeIndex {
  state?: IndexState | null;
  symbols?: FullSymbolRow[];
  callers?: ResolvedCallerRow[];
  facts?: IndexerFileFactsRow[];
  clonePath?: string | null;
}

/** Working in-memory store for the methods the blast path reads. */
function fakeStore(ix: FakeIndex): RepoIntelStore {
  const store: Partial<RepoIntelStore> = {
    getRepoBasics: async () => ({
      id: REPO,
      owner: 'acme',
      name: 'api',
      defaultBranch: 'main',
      clonePath: ix.clonePath ?? null,
    }),
    tryGetIndexState: async () => ix.state ?? null,
    getSymbolRows: async (_r, paths) => (ix.symbols ?? []).filter((s) => paths.includes(s.path)),
    getResolvedCallers: async (_r, _files, names) =>
      (ix.callers ?? []).filter((c) => names.includes(c.toSymbol)),
    getFileFacts: async (_r, files) => (ix.facts ?? []).filter((f) => files.includes(f.filePath)),
  };
  return store as RepoIntelStore;
}

/** Any property read and then called throws — proves the index path never touches the port. */
function untouchable<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get: (_t, prop) => () => {
      throw new Error(`${name}.${String(prop)} must not be called`);
    },
  });
}

function indexed(ix: FakeIndex): RepoIntelService {
  return new RepoIntelService({
    store: fakeStore(ix),
    repoIntelEnabled: true,
    codeIndex: untouchable('codeIndex'),
    parser: untouchable('parser'),
  } as unknown as RepoIntelDeps);
}

function fallback(
  ix: FakeIndex,
  opts: {
    flag?: boolean;
    codeIndex?: RepoIntelDeps['codeIndex'];
  } = {},
): RepoIntelService {
  return new RepoIntelService({
    store: fakeStore(ix),
    repoIntelEnabled: opts.flag ?? true,
    codeIndex: opts.codeIndex ?? { symbols: async () => [], references: async () => [] },
    parser: astGrepSourceParser,
  } as unknown as RepoIntelDeps);
}

const HELPER_INDEX: FakeIndex = {
  symbols: [
    symbol('src/helper.ts', 'helper'),
    symbol('src/a.ts', 'callA'),
    symbol('src/routes.ts', 'routes'),
  ],
  callers: [
    { fromPath: 'src/a.ts', toSymbol: 'helper', line: 3, rank: 0.1 },
    { fromPath: 'src/routes.ts', toSymbol: 'helper', line: 4, rank: 0.9 },
  ],
  facts: [{ filePath: 'src/routes.ts', endpoints: ['GET /x'], crons: ['0 * * * *'] }],
};

describe('getBlastRadius — persistent index', () => {
  it('full index: not degraded, ranked callers, facts, source and commit; no parsing', async () => {
    const blast = await indexed({ ...HELPER_INDEX, state: state() }).getBlastRadius(REPO, [
      'src/helper.ts',
    ]);
    expect(blast).toEqual({
      changedSymbols: [{ file: 'src/helper.ts', name: 'helper', kind: 'function' }],
      callers: [
        { file: 'src/routes.ts', symbol: 'routes', viaSymbol: 'helper', line: 4, rank: 0.9 },
        { file: 'src/a.ts', symbol: 'callA', viaSymbol: 'helper', line: 3, rank: 0.1 },
      ],
      impactedEndpoints: ['GET /x'],
      factsByFile: { 'src/routes.ts': { endpoints: ['GET /x'], crons: ['0 * * * *'] } },
      source: 'index',
      indexedSha: SHA,
      degraded: false,
    });
  });

  it('partial index: degraded with index_partial, the rows still served', async () => {
    const blast = await indexed({
      ...HELPER_INDEX,
      state: state({ status: 'partial' }),
    }).getBlastRadius(REPO, ['src/helper.ts']);
    expect(blast).toMatchObject({ degraded: true, reason: 'index_partial', source: 'index' });
    expect(blast.callers).toHaveLength(2);
  });

  it('partial index without symbols in the changed files: still index_partial', async () => {
    const blast = await indexed({ state: state({ status: 'partial' }) }).getBlastRadius(REPO, [
      'README.md',
    ]);
    expect(blast).toEqual({
      changedSymbols: [],
      callers: [],
      impactedEndpoints: [],
      factsByFile: {},
      source: 'index',
      indexedSha: SHA,
      degraded: true,
      reason: 'index_partial',
    });
  });

  it('full index without symbols in the changed files: not degraded', async () => {
    const blast = await indexed({ state: state() }).getBlastRadius(REPO, ['README.md']);
    expect(blast.degraded).toBe(false);
    expect(blast.reason).toBeUndefined();
  });

  it('an empty indexed sha is left out', async () => {
    const blast = await indexed({
      ...HELPER_INDEX,
      state: state({ lastIndexedSha: '' }),
    }).getBlastRadius(REPO, ['src/helper.ts']);
    expect(blast).not.toHaveProperty('indexedSha');
  });

  it('caps callers per changed symbol, keeping the highest ranked', async () => {
    const callers: ResolvedCallerRow[] = [];
    for (let i = 0; i < 25; i++) {
      callers.push({ fromPath: `src/a${i}.ts`, toSymbol: 'a', line: 1, rank: i });
    }
    for (let i = 0; i < 3; i++) {
      callers.push({ fromPath: `src/b${i}.ts`, toSymbol: 'b', line: 1, rank: 0 });
    }
    const blast = await indexed({
      state: state(),
      symbols: [symbol('src/h.ts', 'a'), symbol('src/h.ts', 'b', 9)],
      callers,
    }).getBlastRadius(REPO, ['src/h.ts']);
    const of = (name: string) => blast.callers.filter((c) => c.viaSymbol === name);
    expect(of('a')).toHaveLength(MAX_CALLERS_PER_SYMBOL);
    expect(of('a').map((c) => c.rank)).toEqual(
      Array.from({ length: MAX_CALLERS_PER_SYMBOL }, (_, i) => 24 - i),
    );
    expect(of('b')).toHaveLength(3);
  });
});

describe('getBlastRadius — persistent index, unordered rows', () => {
  it('keeps the first line of a caller, whatever the row order', async () => {
    const rows: ResolvedCallerRow[] = [9, 3, 5].map((line) => ({
      fromPath: 'src/a.ts',
      toSymbol: 'helper',
      line,
      rank: 0.1,
    }));
    for (const callers of [rows, [...rows].reverse()]) {
      const blast = await indexed({ ...HELPER_INDEX, callers, state: state() }).getBlastRadius(
        REPO,
        ['src/helper.ts'],
      );
      expect(blast.callers.map((c) => c.line)).toEqual([3]);
    }
  });
});

describe('getBlastRadius — fallback', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  async function clone(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'blast-'));
    dirs.push(dir);
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), content);
    }
    return dir;
  }

  it('flag off: flag_off, even when a usable index exists', async () => {
    const svc = fallback({ ...HELPER_INDEX, state: state() }, { flag: false });
    expect(await svc.getBlastRadius(REPO, ['src/helper.ts'])).toMatchObject({
      degraded: true,
      reason: 'flag_off',
      source: 'fallback',
    });
  });

  it('failed state: its degradedReason', async () => {
    const failed = state({ status: 'failed', degraded: true, degradedReason: 'index_failed' });
    expect(await fallback({ state: failed }).getBlastRadius(REPO, ['a.ts'])).toMatchObject({
      degraded: true,
      reason: 'index_failed',
      source: 'fallback',
    });
  });

  it('too-large repo: the stored reason passes through', async () => {
    const tooLarge = state({ status: 'degraded', degraded: true, degradedReason: 'repo_too_large' });
    const blast = await fallback({ state: tooLarge }).getBlastRadius(REPO, ['a.ts']);
    expect(blast.reason).toBe('repo_too_large');
  });

  it('no state: no_data', async () => {
    expect(await fallback({}).getBlastRadius(REPO, ['a.ts'])).toMatchObject({
      degraded: true,
      reason: 'no_data',
      source: 'fallback',
    });
  });

  it('fills factsByFile from the clone, keeps the reason, has no indexed commit', async () => {
    const clonePath = await clone({
      'src/routes.ts': "app.get('/orders', () => helper());\n",
      'src/jobs.ts': "cron.schedule('0 3 * * *', () => helper());\n",
      'src/plain.ts': 'helper();\n',
    });
    const svc = fallback(
      {
        clonePath,
        state: state({ status: 'failed', degraded: true, degradedReason: 'index_failed' }),
      },
      {
        codeIndex: {
          symbols: async () => [
            { path: 'src/helper.ts', name: 'helper', kind: 'function', line: 1 },
          ],
          references: async () =>
            ['src/routes.ts', 'src/jobs.ts', 'src/plain.ts', 'src/helper.ts'].map((fromPath) => ({
              fromPath,
              toSymbol: 'helper',
              line: 1,
            })),
        } as RepoIntelDeps['codeIndex'],
      },
    );
    const blast = await svc.getBlastRadius(REPO, ['src/helper.ts']);
    expect(blast.callers.map((c) => c.file)).toEqual([
      'src/routes.ts',
      'src/jobs.ts',
      'src/plain.ts',
    ]);
    expect(blast.factsByFile).toEqual({
      'src/routes.ts': { endpoints: ['GET /orders'], crons: [] },
      'src/jobs.ts': { endpoints: [], crons: ['0 3 * * *'] },
      'src/plain.ts': { endpoints: [], crons: [] },
    });
    expect(blast).toMatchObject({
      impactedEndpoints: ['GET /orders'],
      degraded: true,
      reason: 'index_failed',
      source: 'fallback',
    });
    // The clone's HEAD need not be the last indexed commit.
    expect(blast).not.toHaveProperty('indexedSha');
  });

  it('skips the qualified Class.method twin, so a method is one changed symbol', async () => {
    const svc = fallback(
      { clonePath: await clone({}) },
      {
        codeIndex: {
          symbols: async () =>
            ['Svc.run', 'run'].map((name) => ({ path: 'src/h.ts', name, kind: 'method', line: 1 })),
          references: async () => [],
        } as RepoIntelDeps['codeIndex'],
      },
    );
    const blast = await svc.getBlastRadius(REPO, ['src/h.ts']);
    expect(blast.changedSymbols.map((s) => s.name)).toEqual(['run']);
  });

  it('caps callers per changed symbol too', async () => {
    const svc = fallback(
      { clonePath: await clone({}) },
      {
        codeIndex: {
          symbols: async () => [{ path: 'src/h.ts', name: 'a', kind: 'function', line: 1 }],
          references: async () =>
            Array.from({ length: 25 }, (_, i) => ({
              fromPath: `src/c${i}.ts`,
              toSymbol: 'a',
              line: 1,
            })),
        } as RepoIntelDeps['codeIndex'],
      },
    );
    const blast = await svc.getBlastRadius(REPO, ['src/h.ts']);
    expect(blast.callers).toHaveLength(MAX_CALLERS_PER_SYMBOL);
  });
});
