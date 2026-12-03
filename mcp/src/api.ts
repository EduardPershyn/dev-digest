import { z } from 'zod';
import { ApiError, ApiUnreachableError, ToolError, isNotFound } from './errors.js';

/**
 * Typed clients of the DevDigest API. `ReadApi` can only send GET requests; `RunApi`
 * adds the two POSTs `run_agent_on_pr` needs. Read-only tools get a `ReadApi` instance,
 * so they cannot write.
 *
 * The schemas cover only the fields the tools use. `test/fixtures/*.json` is parsed by
 * these schemas and, in `server/test/mcp-fixtures.test.ts`, by `@devdigest/shared`.
 */

export const DEFAULT_API_URL = 'http://127.0.0.1:3001';
/** All waits of one `run_agent_on_pr` call must fit the 900 s client timeout in `.mcp.json`. */
const READ_TIMEOUT_MS = 15_000;
/** The API retries GitHub (4 tries of up to 30 s, plus back-off) before it answers. */
const SYNC_TIMEOUT_MS = 150_000;

// ---- Response schemas -----------------------------------------------------------

export const Severity = z.enum(['CRITICAL', 'WARNING', 'SUGGESTION']);
export type Severity = z.infer<typeof Severity>;

export const Agent = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
});
export type Agent = z.infer<typeof Agent>;

export const Repo = z.object({ id: z.string(), full_name: z.string() });
export type Repo = z.infer<typeof Repo>;

export const Pull = z.object({ id: z.string(), number: z.number(), head_sha: z.string() });
export type Pull = z.infer<typeof Pull>;

export const SyncResult = z.object({ pull: Pull, synced: z.boolean() });
export type SyncResult = z.infer<typeof SyncResult>;

export const Run = z.object({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  status: z.string().nullable(), // running | done | failed | cancelled
  error: z.string().nullable(),
});
export type Run = z.infer<typeof Run>;

export const Finding = z.object({
  severity: Severity,
  category: z.string(),
  title: z.string(),
  file: z.string(),
  start_line: z.number(),
  end_line: z.number(),
  rationale: z.string(),
  suggestion: z.string().nullish(),
  kind: z.string().nullish(),
  dismissed_at: z.string().nullable(),
});
export type Finding = z.infer<typeof Finding>;

export const Review = z.object({
  verdict: z.string().nullable(),
  summary: z.string().nullable(),
  score: z.number().nullable(),
  findings: z.array(Finding),
});
export type Review = z.infer<typeof Review>;

export const RunResult = Run.extend({ review: Review.nullable() });
export type RunResult = z.infer<typeof RunResult>;

export const StartedRuns = z.object({ runs: z.array(z.object({ run_id: z.string() })) });

export const ConventionList = z.object({
  candidates: z.array(
    z.object({
      rule: z.string(),
      category: z.string().nullable(),
      status: z.string(),
      evidence_path: z.string(),
      evidence_start_line: z.number().nullable(),
      evidence_end_line: z.number().nullable(),
    }),
  ),
});
export type ConventionList = z.infer<typeof ConventionList>;

export const Blast = z.object({
  changed_symbols: z.array(z.object({})),
  downstream: z.array(
    z.object({
      symbol: z.string(),
      callers: z.array(z.object({ name: z.string(), file: z.string(), line: z.number() })),
      endpoints_affected: z.array(z.string()),
      crons_affected: z.array(z.string()),
    }),
  ),
  summary: z.string(),
  degraded: z.boolean(),
  reason: z.string().nullable(),
  changed_files: z.number(),
});
export type Blast = z.infer<typeof Blast>;

const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

// ---- Clients --------------------------------------------------------------------

export interface ApiOptions {
  /** `DEVDIGEST_API_URL`; loopback hosts only. */
  baseUrl?: string | undefined;
  fetch?: typeof fetch;
  readTimeoutMs?: number;
  syncTimeoutMs?: number;
}

interface RequestOptions {
  method: 'GET' | 'POST';
  timeoutMs: number;
  body?: unknown;
  signal?: AbortSignal | undefined;
}

/** GET-only client. */
export class ReadApi {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #readTimeoutMs: number;

  constructor(options: ApiOptions = {}) {
    this.#baseUrl = loopbackUrl(options.baseUrl || DEFAULT_API_URL);
    this.#fetch = options.fetch ?? fetch;
    this.#readTimeoutMs = options.readTimeoutMs ?? READ_TIMEOUT_MS;
  }

  listAgents(signal?: AbortSignal): Promise<Agent[]> {
    return this.#get('/agents', z.array(Agent), signal);
  }

  listRepos(signal?: AbortSignal): Promise<Repo[]> {
    return this.#get('/repos', z.array(Repo), signal);
  }

  /** The stored PR; the API does not call GitHub for this. */
  getPull(repoId: string, number: number, signal?: AbortSignal): Promise<Pull> {
    return this.#get(`/repos/${segment(repoId)}/pulls/${number}`, Pull, signal);
  }

  /** Every run of a PR, newest first. */
  listRuns(pullId: string, signal?: AbortSignal): Promise<Run[]> {
    return this.#get(`/pulls/${segment(pullId)}/runs`, z.array(Run), signal);
  }

  getRun(runId: string, signal?: AbortSignal): Promise<RunResult> {
    return this.#get(`/runs/${segment(runId)}`, RunResult, signal);
  }

  listConventions(repoId: string, signal?: AbortSignal): Promise<ConventionList> {
    return this.#get(`/repos/${segment(repoId)}/conventions`, ConventionList, signal);
  }

  /** What depends on the symbols a PR changes, from the stored index. */
  getBlast(pullId: string, signal?: AbortSignal): Promise<Blast> {
    return this.#get(`/pulls/${segment(pullId)}/blast`, Blast, signal);
  }

  /** The imported repo called `owner/name` (case-insensitive). */
  async findRepo(fullName: string, signal?: AbortSignal): Promise<Repo> {
    const repos = await this.listRepos(signal);
    const wanted = fullName.trim().toLowerCase();
    const repo = repos.find((r) => r.full_name.toLowerCase() === wanted);
    if (repo) return repo;
    const known = repos.map((r) => r.full_name).slice(0, 10);
    throw new ToolError(
      `Repository "${fullName}" is not in DevDigest.`,
      known.length > 0
        ? `Use owner/name of an imported one (${known.join(', ')}), or ask the user to add it in the studio.`
        : 'No repository is imported yet; ask the user to add it in the studio.',
    );
  }

  /** The agent with this id, or with this name (case-insensitive; names are not unique). */
  async findAgent(ref: string, signal?: AbortSignal): Promise<Agent> {
    const agents = await this.listAgents(signal);
    const wanted = ref.trim().toLowerCase();
    const byId = agents.find((a) => a.id.toLowerCase() === wanted);
    if (byId) return byId;
    const byName = agents.filter((a) => a.name.trim().toLowerCase() === wanted);
    if (byName.length === 1) return byName[0]!;
    if (byName.length > 1) {
      const ids = byName.map((a) => `${a.id} (${a.enabled ? 'enabled' : 'disabled'})`);
      throw new ToolError(
        `Agent name "${ref}" is ambiguous.`,
        `Retry with one of these ids: ${ids.join(', ')}.`,
      );
    }
    throw new ToolError(
      `No DevDigest agent has the name or id "${ref}".`,
      'Call list_agents for the valid names and ids.',
    );
  }

  #get<S extends z.ZodType>(path: string, schema: S, signal?: AbortSignal): Promise<z.output<S>> {
    return this.request(path, schema, { method: 'GET', timeoutMs: this.#readTimeoutMs, signal });
  }

  protected async request<S extends z.ZodType>(
    path: string,
    schema: S,
    options: RequestOptions,
  ): Promise<z.output<S>> {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    let status: number;
    let text: string;
    try {
      const res = await this.#fetch(`${this.#baseUrl}${path}`, {
        method: options.method,
        // A redirect could leave the loopback host.
        redirect: 'error',
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
        ...(options.body !== undefined
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.body) }
          : {}),
      });
      status = res.status;
      text = await res.text();
    } catch (err) {
      if (options.signal?.aborted) throw err; // the client cancelled the call
      throw timeout.aborted
        ? new ApiUnreachableError(
            `The DevDigest API at ${this.#baseUrl} did not answer within ${options.timeoutMs / 1000} s.`,
            'Retry once; if it fails again, ask the user to check the API.',
          )
        : new ApiUnreachableError(
            `The DevDigest API at ${this.#baseUrl} is not reachable.`,
            'Ask the user to start it (./scripts/dev.sh), then retry.',
          );
    }
    const body = parseJson(text);
    if (status < 200 || status >= 300) {
      const envelope = ErrorBody.safeParse(body);
      throw envelope.success
        ? new ApiError(status, envelope.data.error.code, envelope.data.error.message)
        : new ApiError(status, 'http_error', 'no error details');
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new ToolError(
        `The DevDigest API answered ${options.method} ${path} in an unexpected format (${issue?.path.join('.') || 'body'}: ${issue?.message}).`,
        'Ask the user to update and restart the API and the MCP server so their versions match.',
      );
    }
    return parsed.data;
  }
}

/** `ReadApi` plus the only two writes this server makes. */
export class RunApi extends ReadApi {
  readonly #readTimeoutMs: number;
  readonly #syncTimeoutMs: number;

  constructor(options: ApiOptions = {}) {
    super(options);
    this.#readTimeoutMs = options.readTimeoutMs ?? READ_TIMEOUT_MS;
    this.#syncTimeoutMs = options.syncTimeoutMs ?? SYNC_TIMEOUT_MS;
  }

  /** Bring one PR up to date with GitHub; imports it when missing. */
  async syncPull(repo: Repo, number: number, signal?: AbortSignal): Promise<SyncResult> {
    try {
      return await this.request(`/repos/${segment(repo.id)}/pulls/${number}/sync`, SyncResult, {
        method: 'POST',
        timeoutMs: this.#syncTimeoutMs,
        signal,
      });
    } catch (err) {
      if (isNotFound(err)) {
        throw new ToolError(
          `Pull request #${number} does not exist in ${repo.full_name} on GitHub.`,
          'Check the repository and the number with the user.',
        );
      }
      if (err instanceof ApiError && err.status === 502) {
        throw new ToolError(
          `Pull request #${number} of ${repo.full_name} is not in DevDigest and GitHub is unavailable.`,
          'Ask the user to check the GitHub token in the studio settings and the network, then retry.',
        );
      }
      throw err;
    }
  }

  /** Start one agent on a PR; returns the run id. Not cancellable: a started run must be known. */
  async startReview(pullId: string, agentId: string): Promise<string> {
    const started = await this.request(`/pulls/${segment(pullId)}/review`, StartedRuns, {
      method: 'POST',
      timeoutMs: this.#readTimeoutMs,
      body: { agentId },
    });
    const run = started.runs[0];
    if (!run) {
      throw new ToolError(
        'The DevDigest API accepted the review but started no run.',
        'Call get_findings with repo and pr to see the stored runs.',
      );
    }
    return run.run_id;
  }
}

/** The normalized base URL; throws unless the host is the local machine. */
export function loopbackUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`DEVDIGEST_API_URL is not a valid URL: ${raw}`);
  }
  const loopback = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(url.hostname);
  const http = url.protocol === 'http:' || url.protocol === 'https:';
  if (!http || !loopback || url.username || url.password) {
    throw new Error(
      `DEVDIGEST_API_URL must be an http(s) URL of a loopback host (localhost, 127.0.0.0/8, [::1]), without credentials; got host "${url.hostname}".`,
    );
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** One path segment; `.` and `..` would change the path and no id looks like that. */
function segment(value: string): string {
  if (/^\.*$/.test(value)) throw new ToolError(`"${value}" is not a valid id.`, 'Check the id.');
  return encodeURIComponent(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
