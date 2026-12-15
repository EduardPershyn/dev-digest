import { afterEach, describe, it, expect, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AgentManifest, type CiPostAs, type CiTrigger } from '@devdigest/shared';
import {
  buildManifest,
  buildMemoryJsonl,
  replaceWarnings,
  slugify,
  uniqueSlugs,
  type ManifestAgent,
} from '../src/modules/ci/helpers.js';
import { generateWorkflow, validateWorkflow } from '../src/modules/ci/workflow.js';
import { ARTIFACT_NAME, JOB_NAME } from '../src/modules/ci/constants.js';

/**
 * SPEC-04 — the pure CI bundle: manifest, memory.jsonl, slugs, and the generated workflow with
 * its validator (AC-7 – AC-13, EC-1, EC-2). No network, database or Docker.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- fixtures

const AGENT: ManifestAgent = {
  name: 'Security Reviewer',
  provider: 'openrouter',
  model: 'anthropic/claude-sonnet-4',
  systemPrompt: 'You review code for security issues.\nBe precise.',
  strategy: 'single-pass',
  ciFailOn: 'warning',
};

const ALL_TRIGGERS: CiTrigger[] = ['opened', 'synchronize', 'reopened'];
const ALL_POST_AS: CiPostAs[] = ['github_review', 'pr_comment', 'none'];

/** Every non-empty subset of the trigger types, in canonical order. */
function triggerSubsets(): CiTrigger[][] {
  const out: CiTrigger[][] = [];
  for (let mask = 1; mask < 1 << ALL_TRIGGERS.length; mask++) {
    out.push(ALL_TRIGGERS.filter((_, i) => mask & (1 << i)));
  }
  return out;
}

const COMBOS = triggerSubsets().flatMap((triggers) =>
  ALL_POST_AS.map((post_as) => ({ triggers, post_as })),
);

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
}

interface ParsedWorkflow {
  on: Record<string, { types: string[] }>;
  permissions: Record<string, string>;
  jobs: Record<string, { name: string; steps: Step[]; permissions?: unknown }>;
}

function parsed(text: string): ParsedWorkflow {
  return parseYaml(text) as ParsedWorkflow;
}

function allSteps(wf: ParsedWorkflow): Step[] {
  return Object.values(wf.jobs).flatMap((j) => j.steps);
}

const GENERATED = generateWorkflow({ triggers: ['opened', 'synchronize'], post_as: 'github_review' });

// ---------------------------------------------------------------- memory.jsonl (AC-7)

describe('memory.jsonl', () => {
  it('AC-7: no memory rows give an empty file', () => {
    // A workspace without memory still ships memory.jsonl, as an empty file.
    expect(buildMemoryJsonl([])).toBe('');
  });

  it('AC-7: two memory rows give two JSON Lines with id, scope, kind, content and created_at', () => {
    const text = buildMemoryJsonl([
      {
        id: 'm1',
        scope: 'global',
        kind: 'convention',
        content: 'Use zod at every boundary.',
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        id: 'm2',
        scope: 'repo',
        kind: 'decision',
        content: 'Line one\nline two "quoted"',
        createdAt: new Date('2026-12-02T11:30:00Z'),
      },
    ]);
    const lines = text.split('\n').filter((l) => l.length > 0);
    // One row per line, so a multi-line content stays on its own JSON line.
    expect(lines).toHaveLength(2);
    // Each line is a JSON object holding exactly the five documented fields.
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      {
        id: 'm1',
        scope: 'global',
        kind: 'convention',
        content: 'Use zod at every boundary.',
        created_at: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'm2',
        scope: 'repo',
        kind: 'decision',
        content: 'Line one\nline two "quoted"',
        created_at: '2026-12-02T11:30:00.000Z',
      },
    ]);
  });
});

// ---------------------------------------------------------------- manifest (EC-1)

describe('manifest', () => {
  it('EC-1: an agent with no skills gives a manifest with skills: []', () => {
    const manifest = AgentManifest.parse(parseYaml(buildManifest(AGENT, [])));
    // The runner needs no skill files when the manifest lists none.
    expect(manifest.skills).toEqual([]);
  });

  it('EC-1: the manifest carries the agent fields the runner reads, verbatim', () => {
    const manifest = AgentManifest.parse(parseYaml(buildManifest(AGENT, ['owasp', 'secrets'])));
    // Name, provider, model, prompt, skill slugs, strategy and fail-on are written as-is (AC-4).
    expect(manifest).toEqual({
      name: 'Security Reviewer',
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      system_prompt: 'You review code for security issues.\nBe precise.',
      skills: ['owasp', 'secrets'],
      strategy: 'single-pass',
      ci_fail_on: 'warning',
    });
  });
});

// ---------------------------------------------------------------- slugs (EC-2)

describe('slugs', () => {
  it('EC-2: names are slugified to [a-z0-9-] and cannot leave .devdigest/', () => {
    // Path separators, dots and spaces are dropped, so "../../x" can't climb out of the folder.
    expect(slugify('../../x', 'skill')).toBe('x');
    // Spaces and punctuation collapse to single dashes; case is folded.
    expect(slugify('  Secure  Coding: OWASP! ', 'skill')).toBe('secure-coding-owasp');
    // Accented letters keep their base letter.
    expect(slugify('Café Révision', 'skill')).toBe('cafe-revision');
    // A name with nothing usable (emoji only) falls back to the kind's word.
    expect(slugify('🔥🚀', 'skill')).toBe('skill');
    expect(slugify('', 'agent')).toBe('agent');
  });

  it('EC-2: duplicate slugs after normalising get -2, -3 suffixes and stay inside .devdigest/', () => {
    const slugs = uniqueSlugs(['Security', 'security!', 'SECURITY', '../../x', '🔥', '🚀', 'x'], 'skill');
    // Collisions are made unique in order; the first keeps the bare slug.
    expect(slugs).toEqual(['security', 'security-2', 'security-3', 'x', 'skill', 'skill-2', 'x-2']);
    // Every resulting path stays directly under .devdigest/skills/.
    for (const s of slugs) {
      expect(`.devdigest/skills/${s}.md`).toMatch(/^\.devdigest\/skills\/[a-z0-9-]+\.md$/);
    }
  });

  it('EC-2: a suffix never collides with a name that already ends in -2', () => {
    // "a-2" is taken by the second name, so the duplicate "a" must skip to "a-3".
    expect(uniqueSlugs(['a', 'a-2', 'a'], 'skill')).toEqual(['a', 'a-2', 'a-3']);
  });
});

// ---------------------------------------------------------------- generated workflow (AC-8 – AC-12)

// ---------------------------------------------------------------- one agent per repo (EC-6)

describe('replace warning', () => {
  it('EC-6: no other agent on the repository gives no warning', () => {
    // A first install replaces nothing, so nothing is said.
    expect(replaceWarnings('acme/api', [])).toEqual([]);
  });

  it('EC-6: another agent on the repository is named, and the warning says it stops reviewing there', () => {
    const [warning, ...rest] = replaceWarnings('acme/api', ['Security']);
    // One warning names the repository and the agent being replaced.
    expect(rest).toEqual([]);
    expect(warning).toContain('acme/api');
    expect(warning).toContain('"Security"');
    // It says the workflow file is replaced and that agent stops reviewing.
    expect(warning).toContain('devdigest-review.yml');
    expect(warning).toContain('stops reviewing');
  });
});

describe('generated workflow', () => {
  it.each(COMBOS)('AC-8: triggers only on pull_request with %o', ({ triggers, post_as }) => {
    const text = generateWorkflow({ triggers, post_as });
    const wf = parsed(text);
    // `on` holds pull_request alone, with exactly the event types chosen in Configure.
    expect(Object.keys(wf.on)).toEqual(['pull_request']);
    expect(wf.on.pull_request).toEqual({ types: triggers });
    // None of the privileged trigger names appears anywhere in the file.
    for (const banned of ['pull_request_target', 'workflow_run', 'issue_comment']) {
      expect(text).not.toContain(banned);
    }
  });

  it.each(COMBOS)('AC-9: top-level permissions are exactly contents read + pull-requests write (%o)', (combo) => {
    const wf = parsed(generateWorkflow(combo));
    // Least privilege: read the code, write the review, nothing else.
    expect(wf.permissions).toEqual({ contents: 'read', 'pull-requests': 'write' });
    // No job widens them with its own permissions block.
    for (const job of Object.values(wf.jobs)) expect(job.permissions).toBeUndefined();
  });

  it.each(COMBOS)('AC-10: every uses: is pinned to a 40-char SHA with the tag in a comment (%o)', (combo) => {
    const text = generateWorkflow(combo);
    const usesLines = text.split('\n').filter((l) => /^\s*(-\s*)?uses:/.test(l));
    // The workflow uses three actions: checkout, setup-node, upload-artifact.
    expect(usesLines).toHaveLength(3);
    for (const line of usesLines) {
      // owner/repo@<40 hex> followed only by a "# vN…" version comment.
      expect(line).toMatch(/uses: [A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/);
    }
    // The parsed values carry the SHA only, never a tag ref.
    for (const step of allSteps(parsed(text)).filter((s) => s.uses)) {
      expect(step.uses).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/);
    }
  });

  it.each(COMBOS)('AC-11: secrets come only from GitHub Secrets and PR data only as the number (%o)', (combo) => {
    const text = generateWorkflow(combo);
    const steps = allSteps(parsed(text));
    const runnerStep = steps.find((s) => s.run !== undefined);
    // The key reaches the runner step's env from GitHub Secrets and nowhere else.
    expect(runnerStep?.env?.OPENROUTER_API_KEY).toBe('${{ secrets.OPENROUTER_API_KEY }}');
    // The only PR datum passed in is the numeric PR number.
    expect(runnerStep?.env?.PR_NUMBER).toBe('${{ github.event.pull_request.number }}');
    // The publishing method chosen in Configure is passed as a literal.
    expect(runnerStep?.env?.DEVDIGEST_POST_AS).toBe(combo.post_as);
    // No run: script contains an expression at all, so none can read PR title, body or branch.
    for (const s of steps.filter((st) => st.run !== undefined)) expect(s.run).not.toContain('${{');
    // Every expression in the file is one of the three allowed ones.
    const expressions = [...text.matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]);
    expect(new Set(expressions)).toEqual(
      new Set(['secrets.OPENROUTER_API_KEY', 'secrets.GITHUB_TOKEN', 'github.event.pull_request.number']),
    );
  });

  it.each(COMBOS)('AC-12: uploads only devdigest-result.json as devdigest-result under the fixed job name (%o)', (combo) => {
    const wf = parsed(generateWorkflow(combo));
    // One job, keyed and named by the check users mark as required.
    expect(Object.keys(wf.jobs)).toEqual([JOB_NAME]);
    expect(wf.jobs[JOB_NAME]?.name).toBe('devdigest-review');
    const uploads = allSteps(wf).filter((s) => s.uses?.startsWith('actions/upload-artifact@'));
    // Exactly one upload step, always run, carrying the result file and nothing else.
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.if).toBe('always()');
    expect(uploads[0]?.with).toEqual({
      name: ARTIFACT_NAME,
      path: 'devdigest-result.json',
      'if-no-files-found': 'ignore',
    });
    expect(ARTIFACT_NAME).toBe('devdigest-result');
  });

  it('AC-8: the default triggers and post-as give the documented workflow text', () => {
    // The plan's workflow is the source of truth for AC-8 – AC-12.
    expect(GENERATED).toBe(
      [
        '# Generated by DevDigest (Export to CI). Changes are checked again on export.',
        'name: DevDigest review',
        'on:',
        '  pull_request:',
        '    types: [opened, synchronize]',
        'permissions:',
        '  contents: read',
        '  pull-requests: write',
        'jobs:',
        '  devdigest-review:',
        '    name: devdigest-review',
        '    runs-on: ubuntu-latest',
        '    timeout-minutes: 15',
        '    steps:',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
        '        with:',
        '          persist-credentials: false',
        '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
        '        with:',
        '          node-version: 22',
        '      - name: Run DevDigest agent',
        '        run: node .devdigest/runner/index.js',
        '        env:',
        '          OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}',
        '          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}',
        '          PR_NUMBER: ${{ github.event.pull_request.number }}',
        '          DEVDIGEST_POST_AS: github_review',
        '      - name: Upload result',
        '        if: always()',
        '        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2',
        '        with:',
        '          name: devdigest-result',
        '          path: devdigest-result.json',
        '          if-no-files-found: ignore',
        '',
      ].join('\n'),
    );
  });

  it('AC-9: checkout does not keep the token in the working copy', () => {
    const checkout = allSteps(parsed(GENERATED)).find((s) => s.uses?.startsWith('actions/checkout@'));
    // persist-credentials: false keeps GITHUB_TOKEN out of .git/config for later steps.
    expect(checkout?.with).toEqual({ 'persist-credentials': false });
  });
});

// ---------------------------------------------------------------- validateWorkflow (AC-13, NFR-1)

/** The generated workflow with one textual replacement applied (must match exactly once). */
function edited(from: string, to: string): string {
  expect(GENERATED.split(from)).toHaveLength(2);
  return GENERATED.replace(from, to);
}

describe('validateWorkflow', () => {
  it.each(COMBOS)('AC-13: every generated workflow passes the check (%o)', (combo) => {
    // What the studio generates is always installable.
    expect(validateWorkflow(generateWorkflow(combo))).toEqual({ ok: true });
  });

  const failing: { label: string; rule: string; text: () => string }[] = [
    {
      label: 'invalid YAML (EC-8)',
      rule: 'yaml_invalid',
      text: () => edited('    types: [opened, synchronize]', '    types: [opened, synchronize'),
    },
    {
      label: 'a duplicate key',
      rule: 'yaml_invalid',
      text: () => edited('name: DevDigest review\n', 'name: DevDigest review\nname: again\n'),
    },
    {
      label: 'a document that is not a mapping',
      rule: 'yaml_invalid',
      text: () => '- just\n- a list\n',
    },
    {
      label: 'pull_request_target',
      rule: 'trigger',
      text: () => edited('  pull_request:\n', '  pull_request_target:\n'),
    },
    {
      label: 'workflow_run added',
      rule: 'trigger',
      text: () =>
        edited(
          '    types: [opened, synchronize]\n',
          '    types: [opened, synchronize]\n  workflow_run:\n    workflows: [build]\n',
        ),
    },
    {
      label: 'issue_comment added',
      rule: 'trigger',
      text: () =>
        edited('    types: [opened, synchronize]\n', '    types: [opened, synchronize]\n  issue_comment:\n'),
    },
    {
      label: 'an unknown pull_request type',
      rule: 'trigger',
      text: () => edited('    types: [opened, synchronize]', '    types: [opened, labeled]'),
    },
    {
      label: 'an empty pull_request type list',
      rule: 'trigger',
      text: () => edited('    types: [opened, synchronize]', '    types: []'),
    },
    {
      label: 'top-level contents: write',
      rule: 'permissions',
      text: () => edited('  contents: read\n', '  contents: write\n'),
    },
    {
      label: 'an extra top-level permission',
      rule: 'permissions',
      text: () => edited('  pull-requests: write\n', '  pull-requests: write\n  actions: write\n'),
    },
    {
      label: 'top-level write-all',
      rule: 'permissions',
      text: () =>
        edited('permissions:\n  contents: read\n  pull-requests: write\n', 'permissions: write-all\n'),
    },
    {
      label: 'job-level permissions beyond the top level',
      rule: 'permissions',
      text: () =>
        edited(
          '    runs-on: ubuntu-latest\n',
          '    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n',
        ),
    },
    {
      label: 'job-level write-all',
      rule: 'permissions',
      text: () =>
        edited('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    permissions: write-all\n'),
    },
    {
      label: 'an action pinned to a tag',
      rule: 'unpinned_action',
      text: () =>
        edited(
          'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
          'actions/checkout@v4',
        ),
    },
    {
      label: 'a local ./ action',
      rule: 'unpinned_action',
      text: () =>
        edited(
          'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
          './.github/actions/setup',
        ),
    },
    {
      label: 'a docker:// action',
      rule: 'unpinned_action',
      text: () =>
        edited(
          'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
          'docker://alpine:3.20',
        ),
    },
    {
      label: 'an expression inside run:',
      rule: 'untrusted_expression',
      text: () =>
        edited(
          '        run: node .devdigest/runner/index.js\n',
          '        run: echo "${{ github.event.pull_request.title }}" && node .devdigest/runner/index.js\n',
        ),
    },
    {
      label: 'the PR title read through env: (NFR-1, AC-11)',
      rule: 'untrusted_expression',
      text: () =>
        edited(
          '          DEVDIGEST_POST_AS: github_review\n',
          '          DEVDIGEST_POST_AS: github_review\n          TITLE: ${{ github.event.pull_request.title }}\n',
        ),
    },
    {
      label: 'the head branch name passed to an action through with: (NFR-1, AC-11)',
      rule: 'untrusted_expression',
      text: () =>
        edited('          persist-credentials: false\n', '          persist-credentials: false\n          ref: ${{ github.head_ref }}\n'),
    },
    {
      label: 'the whole event serialised into env: (NFR-1, AC-11)',
      rule: 'untrusted_expression',
      text: () =>
        edited(
          '          DEVDIGEST_POST_AS: github_review\n',
          '          DEVDIGEST_POST_AS: github_review\n          EVENT: ${{ toJSON(github.event) }}\n',
        ),
    },
    {
      label: 'an OpenRouter key literal',
      rule: 'secret_literal',
      text: () =>
        edited(
          '          DEVDIGEST_POST_AS: github_review\n',
          '          DEVDIGEST_POST_AS: github_review\n          EXTRA: sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789\n',
        ),
    },
    {
      label: 'a GitHub token literal',
      rule: 'secret_literal',
      text: () =>
        edited(
          'GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}',
          'GITHUB_TOKEN: ghp_abcdefghijklmnopqrstuvwxyz0123456789AB',
        ),
    },
    {
      label: 'a fine-grained GitHub token literal',
      rule: 'secret_literal',
      text: () => `# github_pat_11ABCDEFG0123456789_abcdefghijklmnop\n${GENERATED}`,
    },
    {
      label: 'the OpenRouter secret under another env name (NFR-1, AC-11)',
      rule: 'secret_source',
      text: () =>
        edited(
          '          DEVDIGEST_POST_AS: github_review\n',
          '          DEVDIGEST_POST_AS: github_review\n          LEAK: ${{ secrets.OPENROUTER_API_KEY }}\n',
        ),
    },
    {
      label: 'the OpenRouter secret handed to an action through with: (NFR-1, AC-11)',
      rule: 'secret_source',
      text: () =>
        edited('          persist-credentials: false\n', '          persist-credentials: false\n          token: ${{ secrets.OPENROUTER_API_KEY }}\n'),
    },
    {
      label: 'OPENROUTER_API_KEY not read from secrets',
      rule: 'secret_source',
      text: () =>
        edited(
          'OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}',
          'OPENROUTER_API_KEY: ${{ vars.OPENROUTER_API_KEY }}',
        ),
    },
    {
      label: 'OPENROUTER_API_KEY set in a top-level env from elsewhere',
      rule: 'secret_source',
      text: () => edited('jobs:\n', 'env:\n  OPENROUTER_API_KEY: plain-text-value\njobs:\n'),
    },
  ];

  it.each(failing)('AC-13: $label is rejected with rule $rule', ({ text, rule }) => {
    const result = validateWorkflow(text());
    // The edit is refused, naming the broken rule and a human-readable reason.
    expect(result).toEqual({ ok: false, rule, message: expect.any(String) });
    if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
  });

  it('AC-13: a harmless hand edit (a renamed step, an extra comment) still passes', () => {
    const text = edited('      - name: Upload result\n', '      # keep the result\n      - name: Upload the result\n');
    // Cosmetic edits that keep AC-8 – AC-11 intact are allowed.
    expect(validateWorkflow(text)).toEqual({ ok: true });
  });

  it('AC-13: job-level permissions within the top level are allowed', () => {
    const text = edited(
      '    runs-on: ubuntu-latest\n',
      '    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n',
    );
    // A job may narrow its permissions, never widen them.
    expect(validateWorkflow(text)).toEqual({ ok: true });
  });
});
