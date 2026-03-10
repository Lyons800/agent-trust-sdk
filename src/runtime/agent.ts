import type {
  AgentConfig,
  AgentEvent,
  Message,
  RunContext,
  TenantContext,
  StorageBackend,
  Checkpoint,
} from '../types.js';
import { ToolRegistry } from '../tools/registry.js';
import { SecurityPipeline } from '../security/hooks.js';
import { ContextBuilder } from './context.js';
import { AuditLogger } from '../observability/audit.js';
import { TokenTracker } from '../observability/token_tracker.js';
import { ConsoleEventSink } from '../observability/event_sink.js';
import { agentLoop } from './loop.js';
import { v4 as uuidv4 } from 'uuid';

export interface RunOptions<T = unknown> {
  /** User-provided dependencies */
  deps?: T;
  /** Override tenant context for this run */
  tenant?: TenantContext;
  /** Session ID (auto-generated if not provided) */
  sessionId?: string;
  /** Abort signal */
  abortSignal?: AbortSignal;
  /** Resume from a previous checkpoint */
  resumeToken?: string;
  /** Override max turns for this run */
  maxTurns?: number;
}

export interface RunResult {
  /** Final text output from the agent */
  text: string;
  /** Number of turns taken */
  turns: number;
  /** Total input tokens used */
  inputTokens: number;
  /** Total output tokens used */
  outputTokens: number;
  /** All messages from the conversation */
  messages: Message[];
  /** Session ID for this run */
  sessionId: string;
  /** Trace ID for observability */
  traceId: string;
}

/**
 * The main Agent class — primary API surface.
 *
 * @example
 * ```typescript
 * const agent = new Agent({
 *   id: 'my-agent',
 *   model: 'anthropic/claude-sonnet-4.5',
 *   instructions: 'You are a helpful assistant.',
 *   tools: { weather: weatherTool },
 * })
 *
 * // Simple run
 * const result = await agent.run('What is the weather?')
 *
 * // Streaming
 * for await (const event of agent.stream('What is the weather?')) {
 *   if (event.type === 'text_delta') process.stdout.write(event.text)
 * }
 * ```
 */
export class Agent<T = unknown> {
  readonly config: AgentConfig;
  private registry: ToolRegistry;
  private security?: SecurityPipeline;
  private contextBuilder: ContextBuilder;
  private audit?: AuditLogger;
  private tokenTracker?: TokenTracker;
  private storage?: StorageBackend;
  private initialized = false;

  constructor(config: AgentConfig) {
    this.config = config;
    this.registry = new ToolRegistry();
    this.contextBuilder = new ContextBuilder(config);

    // Set up security pipeline
    if (config.security) {
      this.security = new SecurityPipeline(config.security);
    }

    // Set up observability
    if (config.observability) {
      const sink = config.observability.eventSink ?? new ConsoleEventSink();
      if (config.observability.audit !== false) {
        this.audit = new AuditLogger(config.id, sink);
      }
      if (config.observability.tokenBudget) {
        this.tokenTracker = new TokenTracker({ eventSink: sink });
      }
    }
  }

  /** Initialize the agent (registers tools, initializes providers) */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Register individual tools
    if (this.config.tools) {
      this.registry.registerTools(this.config.tools);
    }

    // Register tool providers
    if (this.config.toolProviders) {
      for (const provider of this.config.toolProviders) {
        if (provider.initialize) await provider.initialize();
        this.registry.registerProvider(provider);
      }
    }

    this.initialized = true;
  }

  /** Run the agent to completion and return the final result */
  async run(input: string | Message[], options?: RunOptions<T>): Promise<RunResult> {
    await this.initialize();

    const messages: Message[] = [];
    let finalText = '';
    let turns = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    const sessionId = options?.sessionId ?? uuidv4();
    const traceId = uuidv4();

    for await (const event of this.stream(input, options)) {
      switch (event.type) {
        case 'text_delta':
          finalText += event.text;
          break;
        case 'complete':
          turns = event.turns;
          inputTokens = event.totalInputTokens;
          outputTokens = event.totalOutputTokens;
          if (event.finalText) finalText = event.finalText;
          break;
        case 'error':
          if (!event.recoverable) {
            throw event.error;
          }
          break;
      }
    }

    return {
      text: finalText,
      turns,
      inputTokens,
      outputTokens,
      messages,
      sessionId,
      traceId,
    };
  }

  /** Stream agent events as an AsyncGenerator */
  async *stream(input: string | Message[], options?: RunOptions<T>): AsyncGenerator<AgentEvent> {
    await this.initialize();

    const sessionId = options?.sessionId ?? uuidv4();
    const traceId = uuidv4();
    const tenant: TenantContext = options?.tenant ?? this.config.tenant ?? {
      orgId: 'default',
    };

    const context: RunContext<T> = {
      deps: (options?.deps ?? {}) as T,
      tenant,
      turn: 0,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      sessionId,
      traceId,
    };

    // Check token budget
    if (this.tokenTracker && !this.tokenTracker.hasRemainingBudget(tenant.orgId)) {
      yield {
        type: 'error',
        error: new Error(`Token budget exceeded for org "${tenant.orgId}"`),
        recoverable: false,
      };
      return;
    }

    // Load knowledge rules into security pipeline
    if (this.security && this.contextBuilder.getKnowledgeGraph()) {
      const rules = await this.contextBuilder.getKnowledgeGraph()!.getRules();
      this.security.setKnowledgeRules(rules);
    }

    // Handle resume from checkpoint
    let existingMessages: Message[] | undefined;
    if (options?.resumeToken && this.storage) {
      const checkpoint = await this.storage.loadCheckpoint(sessionId);
      if (checkpoint) {
        existingMessages = checkpoint.messages;
        context.turn = checkpoint.turn;
      }
    }

    // Override maxTurns if specified in options
    const configOverride = options?.maxTurns
      ? { ...this.config, maxTurns: options.maxTurns }
      : this.config;

    // Run the agent loop
    try {
      yield* agentLoop(configOverride, {
        input,
        context,
        registry: this.registry,
        contextBuilder: this.contextBuilder,
        security: this.security,
        audit: this.audit,
        existingMessages,
        abortSignal: options?.abortSignal,
      });
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));

      // Run onError hooks
      if (this.config.hooks?.onError) {
        const hooks = Array.isArray(this.config.hooks.onError)
          ? this.config.hooks.onError
          : [this.config.hooks.onError];
        for (const hook of hooks) {
          await hook({ error: err, turn: context.turn, context });
        }
      }

      yield { type: 'error', error: err, recoverable: false };
    } finally {
      // Track token usage
      if (this.tokenTracker) {
        this.tokenTracker.record(
          tenant.orgId,
          context.usage.inputTokens,
          context.usage.outputTokens,
          context.usage.costUsd,
        );
      }

      // Flush audit log
      await this.audit?.flush();
    }
  }

  /** Get the tool registry (for advanced use cases) */
  getRegistry(): ToolRegistry {
    return this.registry;
  }

  /** Set a storage backend for checkpointing */
  setStorage(storage: StorageBackend): void {
    this.storage = storage;
  }

  /** Shutdown the agent (cleanup provider resources) */
  async shutdown(): Promise<void> {
    if (this.config.toolProviders) {
      for (const provider of this.config.toolProviders) {
        if (provider.shutdown) await provider.shutdown();
      }
    }
  }

  /**
   * Create a child agent that inherits context from this agent.
   * Useful for delegation patterns.
   */
  child(config: Partial<AgentConfig> & { id: string }): Agent {
    return new Agent({
      ...this.config,
      ...config,
      // Inherit security and observability unless overridden
      security: config.security ?? this.config.security,
      observability: config.observability ?? this.config.observability,
      tenant: config.tenant ?? this.config.tenant,
    });
  }
}
