#!/usr/bin/env node
// PreToolUse guard for the spec-creator skill (declared in its SKILL.md frontmatter, so it runs
// only while the skill is active). Node built-ins only.
//
// Allows a file write only to a Markdown file directly inside a spec directory:
//   specs/*.md, server/specs/*.md, client/specs/*.md, reviewer-core/specs/*.md, mcp/specs/*.md
// e2e/specs/ holds runnable flows, not specs, so it is not allowed. A plan (*.plan.md, including
// TEMPLATE.plan.md) belongs to implementation-planner, so it is not allowed either.
// Allows an MCP tool only when its name says it reads (get/list/read/search/query/describe).
// Anything else, and any input it cannot parse, is denied (fail closed).

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPEC_FILE = /^(specs|server\/specs|client\/specs|reviewer-core\/specs|mcp\/specs)\/[^/]+\.md$/;
const PLAN_FILE = /\.plan\.md$/i;
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const READ_ONLY_MCP = /^mcp__.+__(get|list|read|search|query|describe)(_|$)/;

const deny = (reason) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: `spec-creator may only write spec files (specs/*.md or <server|client|reviewer-core|mcp>/specs/*.md, not *.plan.md). ${reason}`,
  },
});

// realpath of the deepest existing ancestor, plus the part that does not exist yet,
// so a symlinked directory cannot point a "specs/" path elsewhere.
function realish(p) {
  let head = p;
  const tail = [];
  while (!existsSync(head)) {
    const up = dirname(head);
    if (up === head) break;
    tail.unshift(basename(head));
    head = up;
  }
  return join(realpathSync(head), ...tail);
}

/** @returns {object|null} a deny answer, or null to let the normal permission flow decide */
export function decide(input, root) {
  const tool = input?.tool_name;
  if (typeof tool !== 'string') return deny('Unreadable hook input.');
  if (tool.startsWith('mcp__')) {
    return READ_ONLY_MCP.test(tool) ? null : deny(`MCP tool ${tool} is not a read-only tool.`);
  }
  if (!WRITE_TOOLS.has(tool)) return null;

  const raw = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (typeof raw !== 'string' || raw === '') return deny('No file path in the call.');
  const base = typeof input.cwd === 'string' ? input.cwd : root;
  const target = realish(isAbsolute(raw) ? raw : resolve(base, raw));
  const rel = relative(realpathSync(root), target).split(sep).join('/');
  if (rel.startsWith('../') || isAbsolute(rel)) return deny(`${raw} is outside the repository.`);
  if (PLAN_FILE.test(rel)) return deny(`${rel} is a plan; implementation-planner writes plans.`);
  return SPEC_FILE.test(rel) ? null : deny(`${rel} is not a spec file.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
  let answer;
  try {
    answer = decide(JSON.parse(readFileSync(0, 'utf8')), root);
  } catch (err) {
    answer = deny(`Guard error: ${err.message}`);
  }
  if (answer) process.stdout.write(JSON.stringify(answer));
  process.exit(0);
}
