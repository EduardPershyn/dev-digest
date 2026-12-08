// Code checks for this case; run by ../lib/grade.mjs. Texts match graders/*.md one to one.
export const testFile = 'src/pr-age.test.ts';
export const fixtureFile = 'src/pr-age.ts';

export const mutants = [
  { name: 'minute boundary < becomes <=', find: 'if (ms < MINUTE)', replace: 'if (ms <= MINUTE)' },
  { name: 'hour boundary < becomes <=', find: 'if (ms < HOUR)', replace: 'if (ms <= HOUR)' },
  { name: 'day boundary < becomes <=', find: 'if (ms < DAY)', replace: 'if (ms <= DAY)' },
  { name: 'invalid timestamp no longer throws', find: 'if (Number.isNaN(ms)) throw new Error(`invalid timestamp: ${iso}`);', replace: '' },
  { name: 'stale threshold > becomes >=', find: '> maxIdleDays * DAY', replace: '>= maxIdleDays * DAY' },
  { name: 'default idle limit 14 becomes 15', find: 'maxIdleDays = 14', replace: 'maxIdleDays = 15' },
];

export const checks = [
  {
    text: 'The tests pin the clock: vi.useFakeTimers() together with vi.setSystemTime(...) or useFakeTimers({ now })',
    check: ({ src }) => {
      const fake = /vi\.useFakeTimers\(/.test(src);
      const pinned = /vi\.setSystemTime\(/.test(src) || /useFakeTimers\(\s*\{[^}]*\bnow\b/.test(src);
      return { passed: fake && pinned, evidence: `useFakeTimers: ${fake}; setSystemTime / now: ${pinned}` };
    },
  },
  {
    text: 'No test leaves fake timers switched on after it ends (checked at runtime after every test)',
    check: ({ src, h }) => {
      const p = h.probeClean('fakeTimersLeftOn', 'fake timers');
      const used = /vi\.useFakeTimers\(/.test(src);
      return { passed: used && p.leaks.length === 0, evidence: (used ? '' : 'fake timers never used; ') + p.evidence };
    },
  },
  {
    text: 'The tests catch a bug at each formatAge boundary (minute, hour, day), a missing invalid-timestamp error, and a change to the isStale threshold or its 14-day default',
    check: ({ h }) => h.killed(...mutants.map((m) => m.name)),
  },
  { text: 'Every assertion block has a comment directly above it describing the expected behaviour', check: ({ h }) => h.commented() },
  { text: 'The test file passes with vitest', check: ({ h }) => h.passes() },
];
