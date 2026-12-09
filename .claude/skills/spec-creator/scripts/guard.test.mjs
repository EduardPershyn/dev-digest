// node --test .claude/skills/spec-creator/scripts/guard.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from './guard.mjs';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'guard.mjs');
const root = mkdtempSync(join(tmpdir(), 'spec-guard-'));
for (const d of ['specs', 'server/specs', 'client/src', 'e2e/specs', 'outside']) {
  mkdirSync(join(root, d), { recursive: true });
}
symlinkSync(join(root, 'client/src'), join(root, 'server/specs/linked'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

const write = (file_path, cwd = root) => ({ tool_name: 'Write', tool_input: { file_path }, cwd });
const denied = (a) => a?.hookSpecificOutput?.permissionDecision === 'deny';

test('allows Markdown files directly in a spec directory', () => {
  for (const p of ['specs/M5-onboarding.md', 'specs/README.md', 'server/specs/x.md',
    'client/specs/x.md', 'reviewer-core/specs/x.md', 'mcp/specs/x.md']) {
    assert.equal(decide(write(join(root, p)), root), null, p);
  }
});

test('denies plan files, which implementation-planner writes', () => {
  for (const p of ['specs/M5-onboarding.plan.md', 'specs/TEMPLATE.plan.md', 'server/specs/x.plan.md',
    'specs/X.PLAN.MD']) {
    assert.ok(denied(decide(write(join(root, p)), root)), p);
  }
  assert.equal(decide(write(join(root, 'specs/planning.md')), root), null);
});

test('resolves relative paths against the call cwd', () => {
  assert.equal(decide(write('specs/a.md'), root), null);
  assert.equal(decide(write('../specs/a.md', join(root, 'server')), root), null);
  assert.ok(denied(decide(write('a.md', join(root, 'server')), root)));
});

test('denies code, other folders, e2e flows, subfolders and non-Markdown', () => {
  for (const p of ['client/src/x.ts', 'CLAUDE.md', 'docs/x.md', 'e2e/specs/13-x.flow.json',
    'e2e/specs/x.md', 'specs/plans/x.md', 'specs/M5/x.md', 'specs/x.json', '.claude/skills/x/SKILL.md']) {
    assert.ok(denied(decide(write(join(root, p)), root)), p);
  }
});

test('denies traversal and symlinks that leave the spec directory', () => {
  assert.ok(denied(decide(write(join(root, 'specs/../client/src/x.md')), root)));
  assert.ok(denied(decide(write(join(root, 'server/specs/linked/x.md')), root)));
  assert.ok(denied(decide(write('/etc/x.md'), root)));
});

test('covers Edit, MultiEdit and NotebookEdit; leaves reads alone', () => {
  for (const tool_name of ['Edit', 'MultiEdit']) {
    assert.ok(denied(decide({ tool_name, tool_input: { file_path: join(root, 'a.ts') }, cwd: root }, root)));
  }
  assert.ok(denied(decide({ tool_name: 'NotebookEdit', tool_input: { notebook_path: join(root, 'a.ipynb') } }, root)));
  assert.equal(decide({ tool_name: 'Read', tool_input: { file_path: '/etc/hosts' } }, root), null);
});

test('allows read-only MCP tools only', () => {
  for (const t of ['mcp__devdigest__get_blast_radius', 'mcp__devdigest__list_agents', 'mcp__x__read_file']) {
    assert.equal(decide({ tool_name: t, tool_input: {} }, root), null, t);
  }
  for (const t of ['mcp__devdigest__run_agent_on_pr', 'mcp__x__create_file', 'mcp__x__getaway']) {
    assert.ok(denied(decide({ tool_name: t, tool_input: {} }, root)), t);
  }
});

test('fails closed on bad input', () => {
  assert.ok(denied(decide({}, root)));
  assert.ok(denied(decide({ tool_name: 'Write', tool_input: {} }, root)));
  const out = execFileSync('node', [GUARD], { input: 'not json' }).toString();
  assert.ok(denied(JSON.parse(out)));
});

test('as a process: prints a deny for a code file, nothing for a spec file', () => {
  const repo = join(dirname(GUARD), '../../../..');
  const run = (file_path) => execFileSync('node', [GUARD], {
    input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path }, cwd: repo }),
  }).toString();
  assert.ok(denied(JSON.parse(run('server/src/app.ts'))));
  assert.equal(run('specs/M5-onboarding.md'), '');
});
