#!/usr/bin/env node
// Code grader for the unit-testing skill evals.
//
//   node grade.mjs <case-name> <run-dir>
//
// <run-dir>/outputs/ holds what the run produced (the test file at the path the case names).
// The test file is graded against the case's PRISTINE fixture (evals/<case>/files/), so a run
// that edited the fixture gains nothing. Writes <run-dir>/grading.json (skill-creator schema)
// and prints a one-line summary.
//
// What it does for each run:
//   1. reads the test file once (static checks: regexes, comment-before-assertion);
//   2. runs it with Vitest against the fixture, with a probe setup file that records, after
//      every test, whether fake timers or a replaced global `fetch` were left behind;
//   3. runs it again against each mutant of the fixture (a deliberate bug from the case's
//      checks.mjs): a mutant is "killed" when at least one test fails.
// Vitest and zod come from reviewer-core/node_modules; `@devdigest/shared` resolves to
// server/src/vendor/shared, as in reviewer-core.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const EVALS = resolve(HERE, '..');
const REPO = resolve(EVALS, '../../../..');
const VITEST = join(REPO, 'reviewer-core/node_modules/.bin/vitest');

const [caseName, runDirArg] = process.argv.slice(2);
if (!caseName || !runDirArg) {
  console.error('usage: node grade.mjs <case-name> <run-dir>');
  process.exit(2);
}
const runDir = resolve(runDirArg);
const caseDir = join(EVALS, caseName);
const spec = await import(pathToFileURL(join(caseDir, 'checks.mjs')).href);

// ---------- sandbox: node_modules link, vitest config, probe ----------
const box = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'ut-grade-'));
symlinkSync(join(REPO, 'reviewer-core/node_modules'), join(box, 'node_modules'));
writeFileSync(
  join(box, 'probe.mjs'),
  `import { afterEach, vi } from 'vitest';
import { appendFileSync } from 'node:fs';
const realFetch = globalThis.fetch;
afterEach((ctx) => {
  if (!process.env.UT_PROBE) return;
  appendFileSync(process.env.UT_PROBE, JSON.stringify({
    test: ctx.task.name,
    fakeTimersLeftOn: vi.isFakeTimers(),
    fetchLeftReplaced: globalThis.fetch !== realFetch,
  }) + '\\n');
});
`,
);
writeFileSync(
  join(box, 'vitest.config.mjs'),
  `export default {
  resolve: { alias: { '@devdigest/shared': ${JSON.stringify(join(REPO, 'server/src/vendor/shared'))} } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: [${JSON.stringify(join(box, 'probe.mjs'))}],
    sequence: { hooks: 'stack' },
  },
};
`,
);

function findTest(dir, rel = '') {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory() && e.name !== 'node_modules') { const f = findTest(dir, r); if (f) return f; }
    else if (/\.test\.tsx?$/.test(e.name)) return r;
  }
  return null;
}
// a case may omit testFile when its prompt names none: take the run's only *.test.ts
const testRel = spec.testFile ?? findTest(join(runDir, 'outputs')) ?? 'src/missing.test.ts';
const testPath = join(runDir, 'outputs', testRel);
const src = existsSync(testPath) ? readFileSync(testPath, 'utf8') : '';

function vitestRun(label, mutate) {
  const dir = join(box, label.replace(/[^a-z0-9]+/gi, '-'));
  cpSync(join(caseDir, 'files'), dir, { recursive: true });
  if (mutate) {
    const f = join(dir, spec.fixtureFile);
    const before = readFileSync(f, 'utf8');
    if (!before.includes(mutate.find)) throw new Error(`mutant "${mutate.name}": text not found in fixture`);
    writeFileSync(f, before.replace(mutate.find, mutate.replace));
  }
  mkdirSync(dirname(join(dir, testRel)), { recursive: true });
  writeFileSync(join(dir, testRel), src);
  const report = join(dir, 'report.json');
  const probe = join(dir, 'probe.jsonl');
  let exit = 0;
  try {
    execFileSync(VITEST, ['run', '--config', join(box, 'vitest.config.mjs'), '--root', dir, '--reporter=json', `--outputFile=${report}`], {
      cwd: dir,
      env: { ...process.env, UT_PROBE: probe },
      stdio: 'pipe',
      timeout: 120_000,
    });
  } catch (e) {
    exit = e.status ?? 1;
  }
  const r = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : null;
  return {
    exit,
    passed: r?.numPassedTests ?? 0,
    failed: r?.numFailedTests ?? 0,
    total: r?.numTotalTests ?? 0,
    failures: (r?.testResults ?? []).flatMap((f) => f.assertionResults).filter((a) => a.status === 'failed').map((a) => a.fullName),
    probe: existsSync(probe) ? readFileSync(probe, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [],
  };
}

// ---------- static: a comment before each assertion block ----------
function commentCoverage(text) {
  const lines = text.split('\n');
  const start = /^\s*(await\s+)?expect\s*(\(|\.(?!assertions|hasAssertions))/;
  const isComment = (s) => /^\s*(\/\/|\/\*|\*)/.test(s) || /\*\/\s*$/.test(s);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (!start.test(lines[i])) continue;
    let j = i - 1;
    while (j >= 0 && !lines[j].trim()) j--;
    blocks.push({ line: i + 1, commented: j >= 0 && isComment(lines[j]) });
    // consume the rest of this statement and directly following expect statements
    let depth = 0;
    for (;;) {
      depth += (lines[i].match(/\(/g) || []).length - (lines[i].match(/\)/g) || []).length;
      if (depth <= 0 && !start.test(lines[i + 1] ?? '')) break;
      i++;
    }
  }
  return { blocks: blocks.length, uncommented: blocks.filter((b) => !b.commented).map((b) => b.line) };
}

// ---------- run everything, then evaluate the case's checks ----------
const ctx = { src, exists: src.length > 0, comments: commentCoverage(src) };
ctx.base = ctx.exists ? vitestRun('base') : { exit: 1, passed: 0, failed: 0, total: 0, failures: [], probe: [] };
ctx.mutants = {};
for (const m of spec.mutants ?? []) {
  const r = ctx.exists ? vitestRun(m.name, m) : { failed: 0, exit: 0, failures: [] };
  ctx.mutants[m.name] = { killed: r.failed > 0 || r.exit !== 0, by: r.failures.slice(0, 3) };
}
// shared helpers the case checks use
ctx.h = {
  passes: () => ({
    passed: ctx.base.total > 0 && ctx.base.failed === 0 && ctx.base.exit === 0,
    evidence: `vitest against the pristine fixture: ${ctx.base.passed}/${ctx.base.total} passed, ${ctx.base.failed} failed`,
  }),
  commented: () => ({
    passed: ctx.comments.blocks > 0 && ctx.comments.uncommented.length === 0,
    evidence: `${ctx.comments.blocks - ctx.comments.uncommented.length}/${ctx.comments.blocks} assertion blocks have a comment directly above` +
      (ctx.comments.uncommented.length ? `; missing at lines ${ctx.comments.uncommented.join(', ')}` : ''),
  }),
  killed: (...names) => {
    const res = names.map((n) => [n, ctx.mutants[n]]);
    return {
      passed: ctx.base.failed === 0 && res.every(([, m]) => m.killed),
      evidence: res.map(([n, m]) => `${m.killed ? 'killed' : 'SURVIVED'}: ${n}${m.by.length ? ` (failed: ${m.by[0]})` : ''}`).join('; '),
    };
  },
  probeClean: (field, label) => {
    const leaks = ctx.base.probe.filter((p) => p[field]).map((p) => p.test);
    return {
      leaks,
      evidence: `runtime probe after each of ${ctx.base.probe.length} tests: ` +
        (leaks.length ? `${label} left behind after ${leaks.length} (${leaks.slice(0, 3).join('; ')})` : `no ${label} left behind`),
    };
  },
};

const expectations = spec.checks.map((c) => {
  const r = ctx.exists ? c.check(ctx) : { passed: false, evidence: `${testRel} was not written` };
  return { text: c.text, passed: Boolean(r.passed), evidence: r.evidence };
});
rmSync(box, { recursive: true, force: true });

const n = expectations.filter((e) => e.passed).length;
const out = join(runDir, 'grading.json');
const prev = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
writeFileSync(
  out,
  JSON.stringify(
    {
      ...prev,
      grader: 'code: evals/lib/grade.mjs',
      expectations,
      summary: { passed: n, failed: expectations.length - n, total: expectations.length, pass_rate: Math.round((n / expectations.length) * 100) / 100 },
      mutants: ctx.mutants,
    },
    null,
    2,
  ) + '\n',
);
console.log(`${caseName} ${runDir.split('/').slice(-1)[0]}: ${n}/${expectations.length}`);
