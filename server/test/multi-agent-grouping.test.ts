import { describe, it, expect } from 'vitest';
import {
  groupFindings,
  normalizeTitleWords,
  similar,
  titleOverlap,
  type GroupableAgent,
  type GroupableFinding,
  type GroupableItem,
} from '../src/modules/multi-agent/helpers.js';
import { TITLE_OVERLAP_MIN } from '../src/modules/multi-agent/constants.js';

/**
 * SPEC-04 — grouping of a multi-agent run's findings (AC-25, AC-26, AC-27, AC-30, EC-6, EC-12).
 * Pure: no clock, no I/O. Expected groups are worked out by hand from the rule in the spec:
 * same file, inclusive line overlap, and (same category or ≥ 50 % of the shorter title's words).
 */

const AGENT_A = 'agent-a';
const AGENT_B = 'agent-b';
const AGENT_C = 'agent-c';

function f(
  id: string,
  over: Partial<GroupableFinding> = {},
): GroupableFinding {
  return {
    id,
    severity: 'WARNING',
    category: 'bug',
    title: 'Null pointer dereference',
    file: 'src/app.ts',
    start_line: 10,
    end_line: 12,
    ...over,
  };
}

function item(finding: GroupableFinding, agentId: string | null, runId = `run-${agentId}`): GroupableItem {
  return { finding, agentId, runId };
}

function agent(agentId: string | null, status: GroupableAgent['status'] = 'done', runId = `run-${agentId}`): GroupableAgent {
  return { agentId, runId, status };
}

/** Group membership as sorted lists of finding ids, for order-free comparisons. */
function memberIds(groups: ReturnType<typeof groupFindings>): string[][] {
  return groups.map((g) => g.members.map((m) => m.finding_id));
}

/** Deterministic shuffle (mulberry32) so a failing order can be reproduced. */
function shuffled<T>(xs: T[], seed: number): T[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe('title normalization', () => {
  it('AC-25: lower-cases, drops punctuation and splits on whitespace', () => {
    // Case and punctuation do not count as differences between title words.
    expect([...normalizeTitleWords('SQL-injection in `getUser()`!  Query')].sort()).toEqual(
      ['getuser', 'in', 'query', 'sqlinjection'],
    );
  });

  it('AC-25: overlap is shared words over the shorter title, 0 for an empty title', () => {
    // 2 shared words ("missing", "check") ÷ 3 words of the shorter title.
    expect(titleOverlap('Missing null check', 'Missing bounds check on input')).toBeCloseTo(2 / 3);
    // A title with no words cannot be similar by title.
    expect(titleOverlap('!!!', 'Missing check')).toBe(0);
    // The threshold is the spec's 50 %.
    expect(TITLE_OVERLAP_MIN).toBe(0.5);
  });
});

describe('similar (AC-25 pair table)', () => {
  const cases: Array<{ name: string; a: GroupableFinding; b: GroupableFinding; expected: boolean }> = [
    {
      name: 'same file, overlapping lines, same category',
      a: f('1', { title: 'Unchecked input', start_line: 10, end_line: 14 }),
      b: f('2', { title: 'Race on cache write', start_line: 12, end_line: 20 }),
      expected: true,
    },
    {
      name: 'different category but ≥ 50 % title words',
      a: f('1', { category: 'security', title: 'Missing input validation' }),
      b: f('2', { category: 'bug', title: 'Input validation missing for id' }),
      expected: true,
    },
    {
      name: 'different category and < 50 % title words',
      a: f('1', { category: 'security', title: 'Hard-coded secret in config' }),
      b: f('2', { category: 'perf', title: 'Slow loop over users' }),
      expected: false,
    },
    {
      name: 'touching ranges (share one line, inclusive)',
      a: f('1', { start_line: 1, end_line: 5 }),
      b: f('2', { start_line: 5, end_line: 8 }),
      expected: true,
    },
    {
      name: 'adjacent but disjoint ranges',
      a: f('1', { start_line: 1, end_line: 5 }),
      b: f('2', { start_line: 6, end_line: 8 }),
      expected: false,
    },
    {
      name: 'other file',
      a: f('1', { file: 'src/a.ts' }),
      b: f('2', { file: 'src/b.ts' }),
      expected: false,
    },
    {
      name: 'punctuation and case ignored in titles',
      a: f('1', { category: 'security', title: 'SQL Injection!' }),
      b: f('2', { category: 'bug', title: 'sql injection' }),
      expected: true,
    },
    {
      name: '../x.ts is not x.ts (paths compared as strings)',
      a: f('1', { file: '../x.ts' }),
      b: f('2', { file: 'x.ts' }),
      expected: false,
    },
  ];

  for (const c of cases) {
    it(`AC-25: ${c.name}`, () => {
      // The pair groups exactly when file, line overlap and meaning all match.
      expect(similar(c.a, c.b)).toBe(c.expected);
      // The relation is symmetric.
      expect(similar(c.b, c.a)).toBe(c.expected);
    });
  }
});

describe('groupFindings', () => {
  it('AC-25: similar findings of two agents share one group; a lone finding gets its own', () => {
    const items = [
      item(f('a1'), AGENT_A),
      item(f('b1', { start_line: 11, end_line: 11 }), AGENT_B),
      item(f('b2', { file: 'src/other.ts' }), AGENT_B),
    ];
    const groups = groupFindings(items, [agent(AGENT_A), agent(AGENT_B)]);
    // a1 and b1 overlap on the same file with the same category; b2 is alone.
    expect(memberIds(groups)).toEqual([['a1', 'b1'], ['b2']]);
  });

  it('AC-25: findings of one agent are never grouped with each other', () => {
    const items = [item(f('a1'), AGENT_A), item(f('a2'), AGENT_A)];
    const groups = groupFindings(items, [agent(AGENT_A)]);
    // Two identical findings of agent A stay in two groups.
    expect(memberIds(groups)).toEqual([['a1'], ['a2']]);
  });

  it('AC-25: fixed order, first fit — A1, A2 and B1 (RV-1)', () => {
    // A1 (lines 10–12) sorts before A2 (12–14); B1 (12–14) sorts after A2 by agent.
    const items = [
      item(f('B1', { start_line: 12, end_line: 14 }), AGENT_B),
      item(f('A2', { start_line: 12, end_line: 14 }), AGENT_A),
      item(f('A1', { start_line: 10, end_line: 12 }), AGENT_A),
    ];
    const groups = groupFindings(items, [agent(AGENT_A), agent(AGENT_B)]);
    // A1 opens group 1; A2 cannot join it (same agent) and opens group 2; B1 joins the first
    // group it fits, group 1, although it matches A2 just as well.
    expect(memberIds(groups)).toEqual([['A1', 'B1'], ['A2']]);
  });

  it('AC-25: every finding lands in exactly one group; groups come by file, then start line', () => {
    const items = [
      item(f('z', { file: 'src/z.ts', start_line: 1, end_line: 1 }), AGENT_A),
      item(f('late', { start_line: 50, end_line: 51 }), AGENT_B),
      item(f('early', { start_line: 3, end_line: 4 }), AGENT_C),
    ];
    const groups = groupFindings(items, [agent(AGENT_A), agent(AGENT_B), agent(AGENT_C)]);
    // Each finding appears once across all groups.
    expect(memberIds(groups).flat().sort()).toEqual(['early', 'late', 'z']);
    // src/app.ts (3, then 50) comes before src/z.ts.
    expect(groups.map((g) => [g.file, g.start_line])).toEqual([
      ['src/app.ts', 3],
      ['src/app.ts', 50],
      ['src/z.ts', 1],
    ]);
  });

  it("AC-25: a group's id, location and title are its first member's", () => {
    const items = [
      item(f('b1', { title: 'Null deref in handler', start_line: 11, end_line: 20 }), AGENT_B),
      item(f('a1', { title: 'Possible null', start_line: 10, end_line: 12 }), AGENT_A),
    ];
    const [group] = groupFindings(items, [agent(AGENT_A), agent(AGENT_B)]);
    // a1 sorts first (line 10), so the group takes its id, lines and title.
    expect(group).toMatchObject({
      id: 'a1',
      file: 'src/app.ts',
      start_line: 10,
      end_line: 12,
      title: 'Possible null',
    });
  });

  it('AC-26: the same findings in any input order give identical groups', () => {
    const items = [
      item(f('a1'), AGENT_A),
      item(f('a2', { start_line: 11, end_line: 13, title: 'Leaks handle', category: 'perf' }), AGENT_A),
      item(f('b1', { start_line: 12, end_line: 12 }), AGENT_B),
      item(f('b2', { start_line: 13, end_line: 15, title: 'Leaks file handle', category: 'bug' }), AGENT_B),
      item(f('c1', { start_line: 9, end_line: 10, category: 'perf', title: 'Leaks handle' }), AGENT_C),
      item(f('c2', { file: 'src/b.ts' }), AGENT_C),
      item(f('x1', { file: 'src/a.ts', start_line: 1, end_line: 1 }), null, 'run-orphan'),
    ];
    const agents = [agent(AGENT_A), agent(AGENT_B), agent(AGENT_C, 'failed'), agent(null, 'done', 'run-orphan')];
    const reference = groupFindings(items, agents);
    for (let seed = 1; seed <= 20; seed++) {
      // Shuffling the input (and the agent list) never changes the groups.
      expect(groupFindings(shuffled(items, seed), shuffled(agents, seed + 100))).toEqual(reference);
    }
  });

  it('AC-27: members carry the finding id, agent id and agent run id', () => {
    const items = [
      item(f('a1', { severity: 'CRITICAL', title: 'Null deref' }), AGENT_A, 'run-1'),
      item(f('b1', { title: 'Null deref here' }), AGENT_B, 'run-2'),
    ];
    const [group] = groupFindings(items, [agent(AGENT_A, 'done', 'run-1'), agent(AGENT_B, 'done', 'run-2')]);
    // Each member keeps its attribution and its original severity and title.
    expect(group!.members).toEqual([
      { finding_id: 'a1', agent_id: AGENT_A, run_id: 'run-1', severity: 'CRITICAL', title: 'Null deref' },
      { finding_id: 'b1', agent_id: AGENT_B, run_id: 'run-2', severity: 'WARNING', title: 'Null deref here' },
    ]);
  });

  it('AC-27: a finding of a deleted agent is attributed by its run id', () => {
    const items = [item(f('o1'), null, 'run-orphan'), item(f('o2'), null, 'run-orphan-2')];
    const groups = groupFindings(items, [agent(null, 'done', 'run-orphan'), agent(null, 'done', 'run-orphan-2')]);
    // Two deleted agents are told apart by run id, so their findings can still group.
    expect(memberIds(groups)).toEqual([['o1', 'o2']]);
    // The member keeps a null agent id and its run id.
    expect(groups[0]!.members[0]).toMatchObject({ agent_id: null, run_id: 'run-orphan' });
  });
});

describe('conflict flag (AC-30)', () => {
  const three = [agent(AGENT_A), agent(AGENT_B), agent(AGENT_C)];

  it('AC-30: all three done agents flag it with the same severity → no conflict', () => {
    const items = [item(f('a1'), AGENT_A), item(f('b1'), AGENT_B), item(f('c1'), AGENT_C)];
    const groups = groupFindings(items, three);
    // Full agreement is not a conflict.
    expect(groups.map((g) => g.conflict)).toEqual([false]);
  });

  it('AC-30: a done agent without a member → conflict', () => {
    const items = [item(f('a1'), AGENT_A), item(f('b1'), AGENT_B)];
    const groups = groupFindings(items, three);
    // Agent C finished and did not flag it.
    expect(groups.map((g) => g.conflict)).toEqual([true]);
  });

  it('AC-30: members with different severities → conflict (EC-12)', () => {
    const items = [
      item(f('a1', { severity: 'CRITICAL' }), AGENT_A),
      item(f('b1'), AGENT_B),
      item(f('c1'), AGENT_C),
    ];
    const groups = groupFindings(items, three);
    // CRITICAL vs WARNING on the same code is a disagreement.
    expect(groups.map((g) => g.conflict)).toEqual([true]);
  });

  it('AC-30: a failed agent without a member is not a conflict', () => {
    const items = [item(f('a1'), AGENT_A), item(f('b1'), AGENT_B)];
    const groups = groupFindings(items, [agent(AGENT_A), agent(AGENT_B), agent(AGENT_C, 'failed')]);
    // Only done agents count as "did not flag".
    expect(groups.map((g) => g.conflict)).toEqual([false]);
  });

  it('AC-30: one agent in the run → no conflicts (EC-6)', () => {
    const items = [item(f('a1', { severity: 'CRITICAL' }), AGENT_A), item(f('a2', { file: 'src/b.ts' }), AGENT_A)];
    const groups = groupFindings(items, [agent(AGENT_A)]);
    // Each group has the only agent's single finding, so nothing disagrees.
    expect(groups.map((g) => g.conflict)).toEqual([false, false]);
  });
});
