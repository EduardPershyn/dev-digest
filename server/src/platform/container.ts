import type {
  AuthProvider,
  SecretsProvider,
  GitHubClient,
  GitClient,
  CodeIndex,
  Embedder,
  LLMProvider,
} from '@devdigest/shared';
import type { AppConfig } from './config.js';
import type { Db } from '../db/client.js';
import { JobRunner } from './jobs.js';
import { runBus, type RunBus } from './sse.js';
import { LocalSecretsProvider } from '../adapters/secrets/local.js';
import { LocalNoAuthProvider } from '../adapters/auth/local.js';
import { OctokitGitHubClient } from '../adapters/github/octokit.js';
import { SimpleGitClient } from '../adapters/git/simple-git.js';
import { RipgrepCodeIndex } from '../adapters/codeindex/ripgrep.js';
import { OpenAIProvider } from '../adapters/llm/openai.js';
import { AnthropicProvider } from '../adapters/llm/anthropic.js';
import { OpenAIEmbedder } from '../adapters/embedder/openai.js';
import { OpenRouterProvider } from '@devdigest/reviewer-core';
import { estimateCost } from '../adapters/llm/pricing.js';
import { PriceBook } from './price-book.js';
import { ConfigError } from './errors.js';
import { AgentsRepository } from '../modules/agents/repository.js';
import { ReviewRepository } from '../modules/reviews/repository.js';
import { SettingsRepository } from '../modules/settings/repository.js';
import { SkillsRepository } from '../modules/skills/repository.js';
import type { ArchiveReader } from '../modules/skills/ports.js';
import { FflateZipReader } from '../adapters/archive/zip.js';
import type { RepoIntel } from '../modules/repo-intel/types.js';
import { RepoIntelService, type RepoIntelDeps } from '../modules/repo-intel/service.js';
import { RepoIntelRepository } from '../modules/repo-intel/repository.js';
import type { SourceParser } from '../modules/repo-intel/ports.js';
import { astGrepSourceParser } from '../adapters/astgrep/source-parser.js';
import { type DepGraph, DepCruiseGraph } from '../adapters/depgraph/index.js';
import { type Tokenizer, TiktokenTokenizer } from '../adapters/tokenizer/index.js';
import { IntentService } from '../modules/intent/service.js';
import { IntentRepository } from '../modules/intent/repository.js';
import { SYSTEM_PROMPT_TEMPLATE as INTENT_SYSTEM_PROMPT } from '../modules/intent/constants.js';
import { loadDiff } from '../modules/reviews/diff-loader.js';
import { resolveFeatureModel } from '../modules/settings/feature-models.js';
import { loadPromptTemplate } from './prompts.js';
import { listContainedDir, readContainedFile } from './contained-read.js';
import { ContextService } from '../modules/context/service.js';
import { ContextRepository } from '../modules/context/repository.js';
import { BlastService } from '../modules/blast/service.js';
import type { CiArchive, RunnerBundleSource } from '../modules/ci/ports.js';
import { FflateCiArchive } from '../adapters/archive/ci-zip.js';
import { FsRunnerBundle } from '../adapters/ci-runner/fs-bundle.js';

/**
 * DI container. One per app instance. Holds config, db, the JobRunner,
 * the SSE bus, and lazily-constructed adapters resolved through SecretsProvider.
 *
 * Tests construct a container with `overrides` to inject mock adapters; the
 * Services depend on these interfaces, not the concrete classes.
 */
export interface ContainerOverrides {
  secrets?: SecretsProvider;
  auth?: AuthProvider;
  github?: GitHubClient;
  git?: GitClient;
  codeIndex?: CodeIndex;
  embedder?: Embedder;
  /** Pre-built providers by id (skip key lookup). */
  llm?: Partial<Record<'openai' | 'anthropic' | 'openrouter', LLMProvider>>;
  /** repo-intel facade (T1.1+) — tests inject mock RepoIntel implementations. */
  repoIntel?: RepoIntel;
  /** repo-intel T3 adapters — only the indexer pipeline reads these. */
  depgraph?: DepGraph;
  tokenizer?: Tokenizer;
  /** SPEC-04 — the built agent-runner bundle (a fake one, or one whose `read()` is null). */
  ciRunnerBundle?: RunnerBundleSource;
}

export class Container {
  readonly config: AppConfig;
  readonly db: Db;
  readonly secrets: SecretsProvider;
  readonly auth: AuthProvider;
  readonly jobs: JobRunner;
  readonly runBus: RunBus;

  private _git?: GitClient;
  private _github?: GitHubClient;
  private _codeIndex?: CodeIndex;
  private _embedder?: Embedder;
  private llmCache = new Map<string, LLMProvider>();

  // Shared repositories for cross-cutting entities (agents, reviews/pulls,
  // runs). Constructed here, in the composition root, so consuming modules use
  // `container.agentsRepo` instead of reaching into another module's folder.
  private _agentsRepo?: AgentsRepository;
  private _reviewRepo?: ReviewRepository;
  private _settingsRepo?: SettingsRepository;
  private _skillsRepo?: SkillsRepository;
  private _archiveReader?: ArchiveReader;
  private _repoIntel?: RepoIntel;
  private _depgraph?: DepGraph;
  private _tokenizer?: Tokenizer;
  private _priceBook?: PriceBook;
  private _intentService?: IntentService;
  private _contextService?: ContextService;
  private _blastService?: BlastService;
  private _ciArchive?: CiArchive;
  private _ciRunnerBundle?: RunnerBundleSource;

  constructor(config: AppConfig, db: Db, private overrides: ContainerOverrides = {}) {
    this.config = config;
    this.db = db;
    this.secrets = overrides.secrets ?? new LocalSecretsProvider(config.secretsPath);
    this.auth = overrides.auth ?? new LocalNoAuthProvider(db);
    this.runBus = runBus;
    this.jobs = new JobRunner(db);
  }

  get git(): GitClient {
    if (this.overrides.git) return this.overrides.git;
    this._git ??= new SimpleGitClient(this.config.cloneDir, {
      getToken: () => this.secrets.get('GITHUB_TOKEN'),
    });
    return this._git;
  }

  get agentsRepo(): AgentsRepository {
    return (this._agentsRepo ??= new AgentsRepository(this.db));
  }

  get reviewRepo(): ReviewRepository {
    return (this._reviewRepo ??= new ReviewRepository(this.db));
  }

  /** Workspace prefs — shared so any module can resolve its feature model. */
  get settingsRepo(): SettingsRepository {
    return (this._settingsRepo ??= new SettingsRepository(this.db));
  }

  /** M2 — skill library; also the reviews module's SkillResolver. */
  get skillsRepo(): SkillsRepository {
    return (this._skillsRepo ??= new SkillsRepository(this.db));
  }

  /** M2 — read-only in-memory zip access for skill import (never extracts to disk). */
  get archiveReader(): ArchiveReader {
    return (this._archiveReader ??= new FflateZipReader());
  }

  get codeIndex(): CodeIndex {
    if (this.overrides.codeIndex) return this.overrides.codeIndex;
    this._codeIndex ??= new RipgrepCodeIndex(this.git);
    return this._codeIndex;
  }

  /**
   * The repo-intel facade (T1.1). All higher-level features (reviews,
   * blast/onboarding migrations, phantom-gate) code against this interface.
   * Tests inject a mock via `ContainerOverrides.repoIntel`.
   */
  get repoIntel(): RepoIntel {
    if (this.overrides.repoIntel) return this.overrides.repoIntel;
    this._repoIntel ??= new RepoIntelService(this.repoIntelDeps());
    return this._repoIntel;
  }

  /**
   * The ports a RepoIntelService is built from. Used by the `repoIntel`
   * getter and by repo-intel/routes.ts (job handlers), so both instances are
   * assembled identically.
   */
  repoIntelDeps(): RepoIntelDeps {
    return {
      store: new RepoIntelRepository(this.db),
      git: this.git,
      codeIndex: this.codeIndex,
      depgraph: this.depgraph,
      tokenizer: this.tokenizer,
      parser: this.sourceParser,
      repoIntelEnabled: this.config.repoIntelEnabled,
    };
  }

  /** AST + regex source analysis for the repo-intel indexer (pure, in-process). */
  get sourceParser(): SourceParser {
    return astGrepSourceParser;
  }

  /**
   * M3 — the PR intent classifier. ONE shared instance (cached) so the intent
   * routes and the reviews pre-work (through its `IntentProvider` port) share
   * the per-PR in-flight dedupe.
   */
  get intentService(): IntentService {
    this._intentService ??= new IntentService({
      store: new IntentRepository(this.db),
      changedFiles: { diff: (pull, repo) => loadDiff(this.git, this.reviewRepo, pull, repo) },
      docs: { github: () => this.github() },
      model: {
        resolve: async (workspaceId) => {
          const choice = await resolveFeatureModel(this.settingsRepo, workspaceId, 'review_intent');
          return { llm: await this.llm(choice.provider), provider: choice.provider, model: choice.model };
        },
      },
      tokens: this.tokenizer,
      systemPrompt: () => loadPromptTemplate(INTENT_SYSTEM_PROMPT),
    });
    return this._intentService;
  }

  /**
   * M5 — Project Context. ONE shared instance (cached) so the context routes
   * and the reviews pre-work (through its `ProjectContextProvider` port) share
   * the in-memory token cache.
   */
  get contextService(): ContextService {
    this._contextService ??= new ContextService({
      store: new ContextRepository(this.db),
      checkout: {
        list: (clonePath, rel) => listContainedDir(clonePath, rel),
        read: (clonePath, rel) => readContainedFile(clonePath, rel),
      },
      tokens: this.tokenizer,
      globs: this.config.projectContextGlobs,
    });
    return this._contextService;
  }

  /**
   * M4 — Blast Radius, one read of the stored index. Shared so the blast route and the
   * M5 brief module use one instance without the brief reaching into `blast/`.
   */
  get blastService(): BlastService {
    return (this._blastService ??= new BlastService({ source: this.reviewRepo, index: this.repoIntel }));
  }

  /** SPEC-04 — in-memory ZIP for Export to CI (bundle download, result artifacts). */
  get ciArchive(): CiArchive {
    return (this._ciArchive ??= new FflateCiArchive());
  }

  /** SPEC-04 — the built agent-runner that Export to CI ships (`config.ciRunnerDir`). */
  get ciRunnerBundle(): RunnerBundleSource {
    if (this.overrides.ciRunnerBundle) return this.overrides.ciRunnerBundle;
    return (this._ciRunnerBundle ??= new FsRunnerBundle(this.config.ciRunnerDir));
  }

  /** Import-graph builder (dependency-cruiser). T3 indexer pipeline only. */
  get depgraph(): DepGraph {
    if (this.overrides.depgraph) return this.overrides.depgraph;
    this._depgraph ??= new DepCruiseGraph();
    return this._depgraph;
  }

  /** Token counter (js-tiktoken) for the repo-map budget search. */
  get tokenizer(): Tokenizer {
    if (this.overrides.tokenizer) return this.overrides.tokenizer;
    this._tokenizer ??= new TiktokenTokenizer();
    return this._tokenizer;
  }

  /**
   * Live OpenRouter pricing for cost attribution. The lister builds a bare
   * OpenRouter provider just for `/models` (no estimator needed) and degrades to
   * `[]` when no key is configured; the static `estimateCost` table is the
   * fallback for OpenAI/Anthropic and a cold/cold-failed cache.
   */
  get priceBook(): PriceBook {
    this._priceBook ??= new PriceBook(async () => {
      try {
        const key = await this.secrets.get('OPENROUTER_API_KEY');
        if (!key) return [];
        return await new OpenRouterProvider(key).listModels();
      } catch {
        return [];
      }
    }, estimateCost);
    return this._priceBook;
  }

  async github(): Promise<GitHubClient> {
    if (this.overrides.github) return this.overrides.github;
    if (this._github) return this._github;
    const token = await this.secrets.get('GITHUB_TOKEN');
    if (!token) throw new ConfigError('GITHUB_TOKEN is not configured');
    this._github = new OctokitGitHubClient(token);
    return this._github;
  }

  /** Resolve an LLM provider by id; constructs from the secret key, cached. */
  async llm(id: 'openai' | 'anthropic' | 'openrouter'): Promise<LLMProvider> {
    const injected = this.overrides.llm?.[id];
    if (injected) return injected;
    const cached = this.llmCache.get(id);
    if (cached) return cached;
    const provider = await this.buildLlm(id);
    this.llmCache.set(id, provider);
    return provider;
  }

  /**
   * S11 (security hardening) — a provider built from a CANDIDATE key,
   * neither read from nor written to the secrets store and not cached. Used
   * by "Test connection" so a typo is verified before it can overwrite a
   * working key.
   */
  async llmWithKey(id: 'openai' | 'anthropic' | 'openrouter', key: string): Promise<LLMProvider> {
    const injected = this.overrides.llm?.[id];
    if (injected) return injected;
    return this.buildLlm(id, key);
  }

  /** S11 — a GitHub client for a candidate token, not persisted or cached. */
  githubWithToken(token: string): GitHubClient {
    return this.overrides.github ?? new OctokitGitHubClient(token);
  }

  private async buildLlm(
    id: 'openai' | 'anthropic' | 'openrouter',
    keyOverride?: string,
  ): Promise<LLMProvider> {
    if (id === 'openai') {
      const key = keyOverride ?? (await this.secrets.get('OPENAI_API_KEY'));
      if (!key) throw new ConfigError('OPENAI_API_KEY is not configured');
      return new OpenAIProvider(key);
    }
    if (id === 'openrouter') {
      // Single OpenRouter provider lives in reviewer-core (shared with the CI
      // runner); inject the PriceBook so cost attribution uses LIVE OpenRouter
      // prices (with the static table as a fallback) rather than a hardcoded one.
      const key = keyOverride ?? (await this.secrets.get('OPENROUTER_API_KEY'));
      if (!key) throw new ConfigError('OPENROUTER_API_KEY is not configured');
      return new OpenRouterProvider(key, {
        estimateCost: (model, tokensIn, tokensOut) =>
          this.priceBook.estimate(model, tokensIn, tokensOut),
      });
    }
    const key = keyOverride ?? (await this.secrets.get('ANTHROPIC_API_KEY'));
    if (!key) throw new ConfigError('ANTHROPIC_API_KEY is not configured');
    return new AnthropicProvider(key);
  }

  async embedder(): Promise<Embedder> {
    // Injected embedders (tests) always win. Otherwise embeddings are gated by
    // config: when disabled we throw BEFORE constructing the OpenAI client, so
    // the app makes ZERO OpenAI requests. All callers wrap this in try/catch and
    // degrade gracefully (memory/RAG simply returns no hits).
    if (this.overrides.embedder) return this.overrides.embedder;
    if (!this.config.embeddingsEnabled) {
      throw new ConfigError('Embeddings are disabled (set EMBEDDINGS_ENABLED=true to enable memory/RAG)');
    }
    if (this._embedder) return this._embedder;
    const openai = await this.llm('openai');
    this._embedder = new OpenAIEmbedder(openai);
    return this._embedder;
  }

  /**
   * Drop cached provider clients so the next resolve picks up changed secrets.
   * Call after persisting a new API key/PAT via SecretsProvider.set.
   */
  invalidateSecretCaches(): void {
    this.llmCache.clear();
    this._github = undefined;
    this._embedder = undefined;
  }
}
