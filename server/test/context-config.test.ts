import { describe, it, expect } from 'vitest';
import {
  DEFAULT_PROJECT_CONTEXT_GLOBS,
  loadConfig,
  parseProjectContextGlobs,
} from '../src/platform/config.js';

const DEFAULT = '**/{specs,docs,insights}/**/*.md';

describe('PROJECT_CONTEXT_GLOBS (M5)', () => {
  it('AC-2: unset or empty → the default glob', () => {
    expect(DEFAULT_PROJECT_CONTEXT_GLOBS).toEqual([DEFAULT]);
    expect(parseProjectContextGlobs(undefined)).toEqual([DEFAULT]);
    expect(parseProjectContextGlobs('')).toEqual([DEFAULT]);
    expect(parseProjectContextGlobs(' , ,')).toEqual([DEFAULT]);
  });

  it('AC-2: a comma-separated value → its trimmed globs only', () => {
    expect(parseProjectContextGlobs('a/**/*.md, b/*.md')).toEqual(['a/**/*.md', 'b/*.md']);
  });

  it('AC-2: loadConfig exposes projectContextGlobs', () => {
    const env = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
    expect(loadConfig(env).projectContextGlobs).toEqual([DEFAULT]);
    expect(
      loadConfig({ ...env, PROJECT_CONTEXT_GLOBS: 'a/**/*.md, b/*.md' }).projectContextGlobs,
    ).toEqual(['a/**/*.md', 'b/*.md']);
  });
});
