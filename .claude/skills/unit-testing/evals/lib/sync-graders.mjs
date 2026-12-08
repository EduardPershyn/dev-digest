#!/usr/bin/env node
// Regenerates each case's graders/*.md from its checks.mjs, so the two never drift.
// The .md graders are what `claude plugin eval` reads (an LLM judge there); the code in
// checks.mjs is what lib/grade.mjs runs. Usage: node sync-graders.mjs
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EVALS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const c of readdirSync(EVALS, { withFileTypes: true })) {
  const checks = join(EVALS, c.name, 'checks.mjs');
  if (!c.isDirectory() || !existsSync(checks)) continue;
  const spec = await import(pathToFileURL(checks).href);
  const dir = join(EVALS, c.name, 'graders');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  spec.checks.forEach((k, i) => {
    const slug = k.text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).slice(0, 5).join('-');
    writeFileSync(join(dir, `${String(i + 1).padStart(2, '0')}-${slug}.md`), `---\ntype: llm\nfocus: trace\nweight: 1\n---\n\n${k.text}\n`);
  });
  console.log(`${c.name}: ${spec.checks.length} graders`);
}
