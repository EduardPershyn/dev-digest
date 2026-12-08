// Code checks for this case (the owner's four requirements); run by ../lib/grade.mjs.
// Texts match graders/*.md one to one. The prompt does not name a test file, so the grader
// takes the run's only *.test.ts.
export const fixtureFile = 'src/review-stale.ts';
export const mutants = [];

export const checks = [
  {
    text: 'The tests use vi.useFakeTimers() and set a fixed date with vi.setSystemTime()',
    check: ({ src }) => {
      const fake = /vi\.useFakeTimers\(/.test(src);
      const set = /vi\.setSystemTime\(/.test(src);
      return { passed: fake && set, evidence: `useFakeTimers: ${fake}; setSystemTime: ${set}` };
    },
  },
  {
    text: 'vi.useRealTimers() is called in afterEach, and no test leaves fake timers on (checked at runtime)',
    check: ({ src, h }) => {
      const inAfter = /afterEach\(\s*(async\s*)?\(\)\s*=>\s*(\{[^}]*)?vi\.useRealTimers\(/.test(src);
      const p = h.probeClean('fakeTimersLeftOn', 'fake timers');
      return { passed: inAfter && p.leaks.length === 0, evidence: `useRealTimers inside afterEach: ${inAfter}; ${p.evidence}` };
    },
  },
  {
    text: 'isReviewStale itself is not mocked (no vi.mock of its module, no spy on isReviewStale, not redefined in the test)',
    check: ({ src }) => {
      const mocked = src.match(/vi\.(do)?[mM]ock\(\s*['"][^'"]*review-stale[^'"]*['"]/g) ?? [];
      const spied = src.match(/vi\.spyOn\([^)]*isReviewStale/g) ?? [];
      const redefined = /function\s+isReviewStale\s*\(|const\s+isReviewStale\s*=/.test(src);
      return { passed: mocked.length + spied.length === 0 && !redefined, evidence: `module mocks: ${mocked.length}; spies: ${spied.length}; redefined in test: ${redefined}` };
    },
  },
  { text: 'Every expect has a comment directly above it describing the expected behaviour', check: ({ h }) => h.commented() },
];
