import { describe, it, expect } from 'vitest';
import {
  docType,
  groupUsage,
  matchesContext,
  mergeContextPaths,
  splitDocPath,
} from '../src/modules/context/helpers.js';
import { parseProjectContextGlobs } from '../src/platform/config.js';

/** M5 — Project Context domain rules (specs/M5-project-context.md). */

const DEFAULT = parseProjectContextGlobs(undefined);

describe('matchesContext', () => {
  it('the default glob finds .md under specs/docs/insights at any depth, dot-folders included', () => {
    for (const p of [
      'docs/a.md',
      'specs/M5.md',
      'insights/x.md',
      'docs/deep/er/b.md',
      'server/docs/api.md',
      'client/src/specs/c.md',
      '.devdigest/specs/rules.md',
    ]) {
      expect(matchesContext(p, DEFAULT), p).toBe(true);
    }
  });

  it('rejects non-matching names, other extensions and excluded or unsafe paths', () => {
    for (const p of [
      'README.md',
      'src/a.md',
      'docs/x.txt',
      'docs/a.mdx',
      'node_modules/docs/a.md',
      'pkg/node_modules/x/docs/a.md',
      '.git/docs/a.md',
      '../docs/a.md',
      'docs/../../etc/a.md',
      '/abs/docs/a.md',
      'docs//a.md',
      '',
    ]) {
      expect(matchesContext(p, DEFAULT), p).toBe(false);
    }
  });

  it('AC-2: a custom glob finds its files and no longer finds docs/', () => {
    const custom = parseProjectContextGlobs('handbook/**/*.md, RULES.md');
    expect(matchesContext('handbook/team/a.md', custom)).toBe(true);
    expect(matchesContext('RULES.md', custom)).toBe(true);
    expect(matchesContext('docs/a.md', custom)).toBe(false);
    expect(matchesContext('specs/a.md', custom)).toBe(false);
  });

  it('AC-2: unset globs fall back to the default', () => {
    expect(matchesContext('docs/a.md', parseProjectContextGlobs(''))).toBe(true);
  });
});

describe('docType', () => {
  it('EC-11: the nearest matching folder wins', () => {
    expect(docType('docs/specs/a.md')).toBe('specs');
    expect(docType('specs/docs/a.md')).toBe('docs');
    expect(docType('insights/2026/a.md')).toBe('insights');
    expect(docType('.devdigest/specs/a.md')).toBe('specs');
  });

  it('falls back to docs when no folder is specs/docs/insights (custom globs)', () => {
    expect(docType('handbook/a.md')).toBe('docs');
    expect(docType('RULES.md')).toBe('docs');
    // the file name itself is not a folder
    expect(docType('specs.md')).toBe('docs');
  });
});

describe('splitDocPath', () => {
  it('gives the basename and dirname, empty folder at the root', () => {
    expect(splitDocPath('docs/deep/a.md')).toEqual({ name: 'a.md', folder: 'docs/deep' });
    expect(splitDocPath('RULES.md')).toEqual({ name: 'RULES.md', folder: '' });
  });
});

describe('mergeContextPaths', () => {
  it('EC-5: agent paths first, then each skill in order, each path once at its first position', () => {
    expect(
      mergeContextPaths(
        ['a', 'b'],
        [
          { name: 'sec', paths: ['b', 'c'] },
          { name: 'style', paths: ['c', 'd', 'a'] },
        ],
      ),
    ).toEqual([
      { path: 'a', source: 'agent' },
      { path: 'b', source: 'agent' },
      { path: 'c', source: 'sec' },
      { path: 'd', source: 'style' },
    ]);
  });

  it('empty inputs give an empty list', () => {
    expect(mergeContextPaths([], [])).toEqual([]);
    expect(mergeContextPaths([], [{ name: 's', paths: [] }])).toEqual([]);
  });
});

describe('groupUsage', () => {
  it('G-8: an agent attached directly and through a skill is listed once', () => {
    const map = groupUsage(
      [
        { path: 'docs/a.md', id: 'a1', name: 'Zed' },
        { path: 'docs/a.md', id: 'a2', name: 'Alpha' },
        { path: 'docs/a.md', id: 'a1', name: 'Zed' },
      ],
      [{ path: 'docs/a.md', id: 's1', name: 'sec' }],
    );
    expect(map.get('docs/a.md')).toEqual({
      agents: [
        { id: 'a2', name: 'Alpha' },
        { id: 'a1', name: 'Zed' },
      ],
      skills: [{ id: 's1', name: 'sec' }],
    });
    expect(map.get('docs/b.md')).toBeUndefined();
  });
});
