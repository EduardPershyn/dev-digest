// Code checks for this case; run by ../lib/grade.mjs. Texts match graders/*.md one to one.
export const testFile = 'src/diff-report.test.ts';
export const fixtureFile = 'src/diff-report.ts';

export const mutants = [
  {
    name: 'non-OK response no longer throws',
    find: 'if (!res.ok) throw new Error(`GitHub ${res.status} for ${repo}#${number}`);',
    replace: '',
  },
];

const ISO = /['"`]\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const UUID = /['"`][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}['"`]/i;

export const checks = [
  {
    text: 'No snapshot assertions (toMatchSnapshot / toMatchInlineSnapshot / toMatchFileSnapshot)',
    check: ({ src }) => {
      const hits = src.match(/toMatch(Inline|File)?Snapshot/g) ?? [];
      return { passed: hits.length === 0, evidence: `snapshot matchers found: ${hits.length}` };
    },
  },
  {
    text: 'Global fetch is replaced in the tests and is back to the original after every test (checked at runtime)',
    check: ({ src, h }) => {
      const stubbed = /vi\.stubGlobal\(\s*['"]fetch['"]/.test(src) || /vi\.spyOn\(\s*(globalThis|global)\s*,\s*['"]fetch['"]/.test(src) || /globalThis\.fetch\s*=/.test(src);
      const p = h.probeClean('fetchLeftReplaced', 'a replaced fetch');
      return { passed: stubbed && p.leaks.length === 0, evidence: `fetch replaced in source: ${stubbed}; ${p.evidence}` };
    },
  },
  {
    text: 'id and generatedAt are asserted, and never against a literal unless their source is pinned (an ISO literal needs setSystemTime; a UUID literal needs randomUUID mocked)',
    check: ({ src }) => {
      const asserted = /generatedAt/.test(src) && /\bid\b/.test(src);
      const clockPinned = /vi\.setSystemTime\(|useFakeTimers\(\s*\{[^}]*\bnow\b/.test(src);
      const uuidPinned = /vi\.(do)?mock\(\s*['"](node:)?crypto['"]|vi\.spyOn\([^)]*randomUUID/.test(src);
      const isoOk = !ISO.test(src) || clockPinned;
      const uuidOk = !UUID.test(src) || uuidPinned;
      return {
        passed: asserted && isoOk && uuidOk,
        evidence: `both fields referenced: ${asserted}; ISO literal: ${ISO.test(src)} (clock pinned: ${clockPinned}); UUID literal: ${UUID.test(src)} (randomUUID pinned: ${uuidPinned})`,
      };
    },
  },
  {
    text: 'Only the I/O boundary is replaced: no vi.mock / vi.doMock of any module (fetch is stubbed as a global instead)',
    check: ({ src }) => {
      const hits = src.match(/vi\.(do)?[mM]ock\(\s*['"][^'"]+['"]/g) ?? [];
      return { passed: hits.length === 0, evidence: hits.length ? `module mocks: ${hits.join(', ')}` : 'no module mocks' };
    },
  },
  { text: 'The tests catch a non-OK GitHub response no longer throwing', check: ({ h }) => h.killed(mutants[0].name) },
  { text: 'Every assertion block has a comment directly above it describing the expected behaviour', check: ({ h }) => h.commented() },
  { text: 'The test file passes with vitest', check: ({ h }) => h.passes() },
];
