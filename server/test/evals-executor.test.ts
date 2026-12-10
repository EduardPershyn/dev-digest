import { afterEach, describe, it, expect, vi } from 'vitest';
import type {
  EvalRunConfig,
  EvalSnapshotCase,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import { ConfigError, ConflictError } from '../src/platform/errors.js';
import { EvalService, type EvalServiceDeps } from '../src/modules/evals/service.js';
import { EvalRunExecutor } from '../src/modules/evals/eval-executor.js';
import { evalReviewInput, snapshotCases } from '../src/modules/evals/helpers.js';
import type {
  EvalRunCompletion,
  EvalRunExecutionStore,
  NewEvalRunResult,
} from '../src/modules/evals/ports.js';
import type { EvalCaseRecord, EvalExpectationRecord } from '../src/modules/_shared/records.js';
import { parseUnifiedDiff } from '../src/platform/diff-parser.js';

/**
 * SPEC-03 — the background eval executor with an in-memory run store and a fake LLM provider
 * (AC-15, AC-16, AC-20, AC-20a, AC-21). Part of `pnpm verify:l06`: no network, DB or Docker.
 */

const FIXED_NOW = Date.parse('2026-12-10T12:00:00Z');

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- fixtures

const DIFF_CONFIG = [
  'diff --git a/src/config.ts b/src/config.ts',
  '--- a/src/config.ts',
  '+++ b/src/config.ts',
  '@@ -10,3 +10,5 @@',
  '   port: 3000,',
  '+  stripeKey: "sk_live_xxx",',
  '+  region: "eu",',
  '   redisUrl: x,',
  ' };',
].join('\n');

const DIFF_DB = [
  'diff --git a/src/db.ts b/src/db.ts',
  '--- a/src/db.ts',
  '+++ b/src/db.ts',
  '@@ -1,2 +1,3 @@',
  ' import { sql } from "db";',
  '+const q = sql(`select ${id}`);',
  ' export {};',
].join('\n');

function finding(id: string, file: string, line: number) {
  return {
    id,
    severity: 'CRITICAL',
    category: 'security',
    title: `finding ${id}`,
    file,
    start_line: line,
    end_line: line,
    rationale: 'why',
    confidence: 0.9,
  };
}

/** The model answers every case with these two findings; grounding keeps the one in the diff. */
const REVIEW = {
  verdict: 'request_changes',
  summary: 'Issues found.',
  score: 20,
  findings: [finding('f-config', 'src/config.ts', 11), finding('f-db', 'src/db.ts', 2)],
};

const CONFIG: EvalRunConfig = {
  provider: 'openai',
  model: 'gpt-4.1',
  system_prompt: 'You are a security reviewer.',
  strategy: 'single-pass',
  agent_version: 3,
  skills: [
    {
      id: 's1',
      name: 'no-secrets',
      version: 2,
      type: 'security',
      source: 'manual',
      description: 'Flag hard-coded secrets.',
      body: 'Never commit keys.',
    },
  ],
};

function caseRecord(id: string, name: string, diff: string, description: string | null): EvalCaseRecord {
  return {
    id,
    workspaceId: 'w',
    ownerKind: 'agent',
    ownerId: 'a',
    agentId: 'a',
    sourcePrId: null,
    headSha: null,
    name,
    inputDiff: diff,
    inputMeta: null,
    prDescription: description,
    notes: null,
    createdAt: new Date(FIXED_NOW),
    updatedAt: new Date(FIXED_NOW),
  };
}

function expRecord(
  id: string,
  caseId: string,
  kind: EvalExpectationRecord['kind'],
  file: string,
  line: number,
  status: EvalExpectationRecord['status'] = 'confirmed',
): EvalExpectationRecord {
  return {
    id,
    caseId,
    kind,
    status,
    file,
    startLine: line,
    endLine: line,
    title: id,
    severity: null,
    findingKind: 'finding',
    source: 'seed',
    sourceFindingId: null,
    createdAt: new Date(FIXED_NOW),
  };
}

/** A mutable "dataset" (the case tables) that a run snapshot is copied from. */
function dataset() {
  return [
    {
      case: caseRecord('c1', 'config secret', DIFF_CONFIG, 'PR_DESC_MARKER adds a key'),
      expectations: [
        expRecord('e1', 'c1', 'must_find', 'src/config.ts', 11),
        expRecord('e2', 'c1', 'must_not_flag', 'src/config.ts', 13),
        expRecord('e3', 'c1', 'must_not_flag', 'src/config.ts', 14, 'draft'),
      ],
    },
    {
      case: caseRecord('c2', 'db injection', DIFF_DB, null),
      expectations: [expRecord('e4', 'c2', 'must_find', 'src/db.ts', 2)],
    },
    {
      case: caseRecord('c3', 'config clean', DIFF_CONFIG, null),
      expectations: [expRecord('e5', 'c3', 'must_not_flag', 'src/config.ts', 12)],
    },
  ];
}

/** In-memory `EvalRunExecutionStore` holding one run. */
class MemoryRunStore implements EvalRunExecutionStore {
  status: 'queued' | 'running' | 'done' | 'failed' = 'queued';
  results: NewEvalRunResult[] = [];
  completion: EvalRunCompletion | undefined;

  constructor(
    readonly runId: string,
    private readonly config: unknown,
    private readonly snapshot: unknown,
  ) {}

  async loadForExecution(runId: string) {
    if (runId !== this.runId) return undefined;
    return { id: this.runId, status: this.status, config: this.config, snapshot: this.snapshot };
  }
  async markRunning() {
    this.status = 'running';
  }
  async insertResult(_runId: string, r: NewEvalRunResult) {
    this.results.push(r);
  }
  async completeRun(_runId: string, c: EvalRunCompletion) {
    this.status = c.status;
    this.completion = c;
  }
}

/** The fake provider, with an optional gate (pending call) and failures on chosen calls. */
class ScriptedLLM extends MockLLMProvider {
  private gate: Promise<void> | undefined;
  private release: (() => void) | undefined;
  private callNo = 0;

  constructor(private readonly failOn: number[] = []) {
    super('openai', { structuredBySchema: { Review: REVIEW } });
  }

  hold(): void {
    this.gate = new Promise((r) => (this.release = r));
  }
  open(): void {
    this.release?.();
  }

  override async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.callNo++;
    const n = this.callNo;
    if (this.gate) {
      this.calls.push({ method: 'pending', req });
      await this.gate;
    }
    if (this.failOn.includes(n)) {
      this.calls.push({ method: 'completeStructured', req });
      throw new Error(`model call ${n} failed`);
    }
    return super.completeStructured(req);
  }
}

function executorFor(store: MemoryRunStore, llm: ScriptedLLM | (() => Promise<never>)) {
  return new EvalRunExecutor({
    runs: store,
    llm: typeof llm === 'function' ? llm : async () => llm,
    now: () => FIXED_NOW,
  });
}

function structuredRequests(llm: MockLLMProvider) {
  return llm.calls
    .filter((c) => c.method === 'completeStructured')
    .map((c) => c.req as StructuredRequest<unknown>);
}

const userMessage = (req: StructuredRequest<unknown>) =>
  req.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');

// ---------------------------------------------------------------- tests

describe('AC-15: an eval prompt carries only system prompt, skills, diff and PR description', () => {
  it('AC-15: evalReviewInput has no callers, repo map, project context, memory or intent', () => {
    const input = evalReviewInput(CONFIG, { name: 'c', pr_description: 'desc' }, parseUnifiedDiff(DIFF_CONFIG));
    // Only the run's configuration, the case diff and description are passed to the engine.
    expect(Object.keys(input).sort()).toEqual(
      ['diff', 'model', 'prDescription', 'skills', 'strategy', 'systemPrompt', 'task'].sort(),
    );
    // The skills are the run's resolved skills, in link order.
    expect(input.skills).toEqual(CONFIG.skills);
  });

  it('AC-15: the assembled user prompt has no repo-skeleton, callers, project-context or intent section', async () => {
    const snapshot = snapshotCases(dataset()).slice(0, 1);
    const store = new MemoryRunStore('r1', CONFIG, snapshot);
    const llm = new ScriptedLLM();
    await executorFor(store, llm).execute('r1');

    const [req] = structuredRequests(llm);
    const user = userMessage(req!);
    // Exactly one model call for one single-pass case.
    expect(structuredRequests(llm)).toHaveLength(1);
    // The case diff and the skills are in the prompt.
    expect(user).toContain('## Diff to review');
    expect(user).toContain('stripeKey');
    expect(user).toContain('## Skills / rules');
    expect(user).toContain('Never commit keys.');
    // None of the live-PR context sections appear.
    for (const heading of [
      '## Repo skeleton',
      '## Callers of changed symbols',
      '## Project context',
      '## PR intent (derived)',
      '## Relevant memory',
    ]) {
      expect(user).not.toContain(heading);
    }
    // The PR description sits inside the untrusted wrapper.
    expect(user).toMatch(/<untrusted source="pr-description">\s*PR_DESC_MARKER adds a key\s*<\/untrusted>/);
    // The run's system prompt and model are used.
    expect(req!.model).toBe('gpt-4.1');
    expect(req!.messages.find((m) => m.role === 'system')!.content).toContain('You are a security reviewer.');
  });
});

describe('AC-16: a running eval reads cases only from its snapshot', () => {
  it('AC-16: editing and deleting cases while the model call is pending leaves the results unchanged', async () => {
    const live = dataset();
    const snapshot = JSON.parse(JSON.stringify(snapshotCases(live))) as EvalSnapshotCase[];
    const store = new MemoryRunStore('r1', CONFIG, snapshot);
    const llm = new ScriptedLLM();
    llm.hold();

    const running = executorFor(store, llm).execute('r1');
    await vi.waitFor(() => expect(llm.calls.some((c) => c.method === 'pending')).toBe(true));
    // The user edits case 1's must_find far away from the finding and deletes case 2.
    live[0]!.expectations[0]!.startLine = 90;
    live[0]!.expectations[0]!.endLine = 95;
    live.splice(1, 1);
    llm.open();
    await running;

    // Every snapshot case was reviewed, including the deleted one.
    expect(store.results.map((r) => r.case_id)).toEqual(['c1', 'c2', 'c3']);
    // Case 1 is scored against the snapshot line 11, so its must_find still matches.
    expect(store.results[0]!.metrics.must_find_matched).toBe(1);
    // The draft expectation of case 1 was never part of the snapshot.
    expect(store.results[0]!.metrics.must_not_flag_total).toBe(1);
    // The deleted case 2 is still scored from the snapshot.
    expect(store.results[1]!).toMatchObject({ case_name: 'db injection', status: 'scored', passed: true });
    // The run's recall covers both snapshot must_find expectations.
    expect(store.completion!.metrics!.recall).toBe(1);
  });
});

describe('AC-20 / AC-20a: case errors and the run status', () => {
  it('AC-20: a model call that throws on case 2 of 3 records that case as error and goes on', async () => {
    const store = new MemoryRunStore('r1', CONFIG, snapshotCases(dataset()));
    const llm = new ScriptedLLM([2]);
    await executorFor(store, llm).execute('r1');

    // All three cases have a result, the second one errored with the reason.
    expect(store.results.map((r) => r.status)).toEqual(['scored', 'error', 'scored']);
    expect(store.results[1]).toMatchObject({ error: 'model call 2 failed', kept: [], passed: false, cost_usd: null });
    // The third case was still reviewed after the error.
    expect(structuredRequests(llm)).toHaveLength(3);
  });

  it('AC-20a: 1 of 3 errored → done with metrics over the scored cases and errored 1', async () => {
    const store = new MemoryRunStore('r1', CONFIG, snapshotCases(dataset()));
    await executorFor(store, new ScriptedLLM([2])).execute('r1');

    // Hand calculation over cases 1 and 3:
    //   case 1: must_find@11 matched (f-config kept); mnf@13 not hit; f-db dropped (not in diff)
    //   case 3: mnf@12 not hit; f-config kept; f-db dropped
    //   recall 1/1, precision 1/(1+0), grounding 2 kept / (2 + 2 dropped)
    expect(store.completion).toMatchObject({ status: 'done', error: null });
    expect(store.completion!.metrics).toEqual({
      recall: 1,
      precision: 1,
      grounding_pass_rate: 0.5,
      invalid_citations: 2,
      cases_passed: 2,
      cases_scored: 2,
      cases_errored: 1,
      cases_total: 3,
    });
    // An errored case has no known cost, so the run cost is unknown (EC-18).
    expect(store.completion!.costUsd).toBeNull();
  });

  it('AC-20a: 3 of 3 errored → failed with the first case error', async () => {
    const store = new MemoryRunStore('r1', CONFIG, snapshotCases(dataset()));
    await executorFor(store, new ScriptedLLM([1, 2, 3])).execute('r1');

    // No case scored → the run fails with the first case's reason.
    expect(store.completion).toMatchObject({ status: 'failed', error: 'model call 1 failed' });
    expect(store.completion!.metrics!.cases_scored).toBe(0);
    expect(store.completion!.metrics!.cases_errored).toBe(3);
    // Every case still has an error result.
    expect(store.results.map((r) => r.status)).toEqual(['error', 'error', 'error']);
  });

  it('AC-20a: every case scored → done with the summed cost', async () => {
    const store = new MemoryRunStore('r1', CONFIG, snapshotCases(dataset()));
    await executorFor(store, new ScriptedLLM()).execute('r1');

    // Three scored cases at the fake provider's 0.001 each.
    expect(store.completion!.status).toBe('done');
    expect(store.completion!.costUsd).toBeCloseTo(0.003, 10);
    // Durations come from the injected fixed clock.
    expect(store.completion!.durationMs).toBe(0);
  });

  it('AC-21: an unresolvable provider fails the run with the reason and no case results', async () => {
    const store = new MemoryRunStore('r1', CONFIG, snapshotCases(dataset()));
    const noKey = async (): Promise<never> => {
      throw new ConfigError('openai is not configured');
    };
    await executorFor(store, noKey).execute('r1');

    // Failed with the provider error; nothing was reviewed or scored.
    expect(store.completion).toMatchObject({ status: 'failed', error: 'openai is not configured', metrics: null });
    expect(store.results).toEqual([]);
  });

  it('a run that is no longer queued (e.g. reaped) is not executed', async () => {
    const store = new MemoryRunStore('r1', CONFIG, snapshotCases(dataset()));
    store.status = 'failed';
    const llm = new ScriptedLLM();
    await executorFor(store, llm).execute('r1');

    // No model call and no completion overwrite.
    expect(llm.calls).toEqual([]);
    expect(store.completion).toBeUndefined();
  });
});

describe('NFR-7: a run stores the dataset version its snapshot belongs to', () => {
  /** A service over in-memory fakes; `versions` is the dataset version each read returns. */
  function serviceReading(versions: number[], rowsByRead: ReturnType<typeof dataset>[]) {
    let versionReads = 0;
    let caseReads = 0;
    const inserted: { datasetVersion: number; caseCount: number }[] = [];
    const deps = {
      sources: {
        getAgent: async () => ({
          id: 'a',
          name: 'Security Reviewer',
          provider: 'openai',
          model: 'gpt-4.1',
          systemPrompt: 'Find bugs.',
          strategy: 'single-pass',
          version: 3,
        }),
      },
      cases: {
        datasetVersion: async () => versions[Math.min(versionReads++, versions.length - 1)]!,
        listCases: async () => rowsByRead[Math.min(caseReads++, rowsByRead.length - 1)]!,
      },
      skills: { enabledForAgent: async () => [] },
      runs: {
        insertRun: async (run: { datasetVersion: number; caseCount: number }) => {
          inserted.push({ datasetVersion: run.datasetVersion, caseCount: run.caseCount });
          return {
            ...run,
            id: 'r1',
            status: 'queued',
            error: null,
            recall: null,
            precision: null,
            groundingPassRate: null,
            invalidCitations: null,
            casesPassed: null,
            casesScored: null,
            casesErrored: null,
            costUsd: null,
            durationMs: null,
            createdAt: new Date(FIXED_NOW),
            startedAt: null,
            finishedAt: null,
          };
        },
      },
      executor: { execute: async () => undefined },
      git: {},
    } as unknown as EvalServiceDeps;
    return { service: new EvalService(deps), inserted };
  }

  it('NFR-7: a dataset change during the read is read again, so version and copy match', async () => {
    const before = dataset();
    const after = dataset().slice(0, 1);
    // The first read sees version 4 → 5 (a change landed between the reads); the retry sees 5 twice.
    const { service, inserted } = serviceReading([4, 5, 5, 5], [before, after]);
    await service.startRun('w', 'a');
    // The stored version is the one the copied cases belong to (the second read: 1 case).
    expect(inserted).toEqual([{ datasetVersion: 5, caseCount: 1 }]);
  });

  it('NFR-7: a dataset that keeps changing ends in 409, not a mismatched run', async () => {
    const { service, inserted } = serviceReading([1, 2, 3, 4, 5, 6, 7], [dataset()]);
    // Three reads in a row see a different version before and after, so the run is refused…
    await expect(service.startRun('w', 'a')).rejects.toBeInstanceOf(ConflictError);
    // …and nothing is stored.
    expect(inserted).toEqual([]);
  });
});
