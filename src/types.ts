/**
 * @agent-trust/sdk — Core Types
 *
 * Every type in the SDK flows from these foundations.
 * Design principles:
 * - Discriminated unions over optional fields
 * - Zod schemas for runtime validation, TS types for compile-time
 * - Provider-agnostic message format
 * - Bi-temporal where applicable
 */

// ============================================================================
// Messages (provider-agnostic)
// ============================================================================

export interface TextContent {
  type: 'text';
  text: string;
}

export interface ImageContent {
  type: 'image';
  source: { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string };
}

export interface ToolUseContent {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultContent {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

export interface ThinkingContent {
  type: 'thinking';
  thinking: string;
}

export type ContentBlock = TextContent | ImageContent | ToolUseContent | ToolResultContent | ThinkingContent;

export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string | ContentBlock[];
  metadata?: Record<string, unknown>;
}

// ============================================================================
// Tools
// ============================================================================

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResult {
  toolUseId: string;
  content: string;
  isError: boolean;
}

// ============================================================================
// Agent Events (AsyncGenerator yields these)
// ============================================================================

export type AgentEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'tool_start'; toolUseId: string; toolName: string; input: Record<string, unknown> }
  | { type: 'tool_end'; toolUseId: string; toolName: string; result: ToolResult }
  | { type: 'tool_blocked'; toolUseId: string; toolName: string; reason: string }
  | { type: 'approval_required'; toolUseId: string; toolName: string; input: Record<string, unknown>; resumeToken: string }
  | { type: 'turn_complete'; turn: number; inputTokens: number; outputTokens: number }
  | { type: 'complete'; turns: number; totalInputTokens: number; totalOutputTokens: number; finalText: string }
  | { type: 'error'; error: Error; recoverable: boolean };

// ============================================================================
// Agent Configuration
// ============================================================================

export interface AgentConfig {
  /** Unique agent identifier */
  id: string;
  /** Human-readable name */
  name?: string;
  /** System prompt or async function returning one */
  instructions: string | ((context: RunContext) => string | Promise<string>);
  /** Model identifier (e.g., 'anthropic/claude-sonnet-4.5', 'openai/gpt-4.1') */
  model: string | ((context: RunContext) => string | Promise<string>);
  /** Tool providers and individual tools */
  tools?: Record<string, ToolHandler>;
  /** Tool providers (grouped tools) */
  toolProviders?: ToolProvider[];
  /** Security hooks */
  hooks?: AgentHooks;
  /** Max turns before stopping */
  maxTurns?: number;
  /** Max budget in USD before stopping */
  maxBudgetUsd?: number;
  /** Stop conditions */
  stopWhen?: StopCondition | StopCondition[];
  /** Pre-step hook for dynamic tool/model selection */
  prepareStep?: PrepareStepFn;
  /** Enable extended thinking */
  thinking?: boolean | { budgetTokens: number };
  /** Structured output schema (Zod or JSON Schema) */
  outputSchema?: Record<string, unknown>;
  /** Subagents this agent can delegate to */
  agents?: Record<string, AgentConfig>;
  /** Identity configuration */
  identity?: IdentityConfig;
  /** Security configuration */
  security?: SecurityConfig;
  /** Knowledge graph configuration */
  knowledge?: KnowledgeConfig;
  /** Observability configuration */
  observability?: ObservabilityConfig;
  /** Multi-tenancy context */
  tenant?: TenantContext;
}

// ============================================================================
// Tool Handlers
// ============================================================================

export interface ToolHandler {
  description: string;
  inputSchema: Record<string, unknown>;
  /** Whether this tool needs human approval before execution */
  needsApproval?: boolean | ((input: Record<string, unknown>, context: RunContext) => boolean | Promise<boolean>);
  /** Execute the tool */
  execute: (input: Record<string, unknown>, context: ToolContext) => Promise<unknown>;
}

export interface ToolProvider {
  name: string;
  description?: string;
  isAvailable(): boolean;
  getTools(): Record<string, ToolHandler>;
  initialize?(): Promise<void>;
  shutdown?(): Promise<void>;
}

export interface ToolContext extends RunContext {
  toolUseId: string;
  toolName: string;
  abortSignal: AbortSignal;
}

// ============================================================================
// Run Context (dependency injection)
// ============================================================================

export interface RunContext<T = unknown> {
  /** User-provided dependencies (DB connections, API clients, etc.) */
  deps: T;
  /** Current tenant context */
  tenant: TenantContext;
  /** Current turn number */
  turn: number;
  /** Accumulated token usage */
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  /** Session ID for this run */
  sessionId: string;
  /** Trace ID for observability */
  traceId: string;
}

// ============================================================================
// Loop Control
// ============================================================================

export type StopCondition = (state: StopConditionState) => boolean | Promise<boolean>;

export interface StopConditionState {
  turn: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  lastToolCall?: { name: string; result: unknown };
  steps: StepInfo[];
}

export interface StepInfo {
  turn: number;
  toolCalls: Array<{ name: string; input: Record<string, unknown>; result: unknown }>;
  inputTokens: number;
  outputTokens: number;
}

export type PrepareStepFn = (state: {
  turn: number;
  messages: Message[];
  steps: StepInfo[];
  context: RunContext;
}) => Promise<PrepareStepResult | void> | PrepareStepResult | void;

export interface PrepareStepResult {
  /** Override model for this step */
  model?: string;
  /** Override available tools for this step */
  activeTools?: string[];
  /** Force tool use */
  toolChoice?: 'auto' | 'required' | { name: string };
  /** Override/trim messages */
  messages?: Message[];
  /** Additional system prompt content for this step */
  systemSuffix?: string;
}

// ============================================================================
// Hooks (security + lifecycle)
// ============================================================================

export interface AgentHooks {
  /** Before a tool executes. Can allow, deny, or modify input. */
  preToolUse?: PreToolUseHook | PreToolUseHook[];
  /** After a tool executes successfully. For logging, learning. */
  postToolUse?: PostToolUseHook | PostToolUseHook[];
  /** After each turn completes. For incremental processing. */
  postTurn?: PostTurnHook | PostTurnHook[];
  /** Before each LLM call. For context modification. */
  preLlmCall?: PreLlmCallHook | PreLlmCallHook[];
  /** When the agent run completes. */
  onComplete?: OnCompleteHook | OnCompleteHook[];
  /** When an error occurs. */
  onError?: OnErrorHook | OnErrorHook[];
}

export type PreToolUseHook = (
  event: { toolName: string; input: Record<string, unknown>; context: RunContext }
) => Promise<PreToolUseResult>;

export type PreToolUseResult =
  | { action: 'allow' }
  | { action: 'allow'; modifiedInput: Record<string, unknown> }
  | { action: 'deny'; reason: string }
  | { action: 'require_approval'; reason?: string };

export type PostToolUseHook = (
  event: { toolName: string; input: Record<string, unknown>; result: ToolResult; context: RunContext }
) => Promise<void>;

export type PostTurnHook = (
  event: { turn: number; messages: Message[]; context: RunContext }
) => Promise<void>;

export type PreLlmCallHook = (
  event: { messages: Message[]; tools: ToolDefinition[]; context: RunContext }
) => Promise<{ messages?: Message[]; tools?: ToolDefinition[] } | void>;

export type OnCompleteHook = (
  event: { turns: number; finalText: string; context: RunContext }
) => Promise<void>;

export type OnErrorHook = (
  event: { error: Error; turn: number; context: RunContext }
) => Promise<void>;

// ============================================================================
// Security
// ============================================================================

export type AutonomyLevel = 'shadow' | 'approve_always' | 'auto';

export interface SecurityConfig {
  /** Default autonomy level for all tools */
  defaultAutonomy?: AutonomyLevel;
  /** Per-tool autonomy overrides (supports glob patterns) */
  toolAutonomy?: Record<string, AutonomyLevel>;
  /** Policy rules */
  policies?: PolicyRule[];
  /** Enable risk scoring */
  riskScoring?: boolean;
  /** Custom risk scorer */
  riskScorer?: (toolName: string, input: Record<string, unknown>) => Promise<RiskScore>;
}

export interface PolicyRule {
  id: string;
  name: string;
  /** Higher priority wins */
  priority: number;
  /** Scope of the policy */
  scope: 'user' | 'team' | 'org' | 'system';
  /** When to apply this policy */
  conditions: PolicyCondition;
  /** What to do when conditions match */
  effect: 'allow' | 'deny' | 'require_approval';
  /** Why this policy exists */
  reason?: string;
}

export interface PolicyCondition {
  /** Tool name patterns (glob) */
  tools?: string[];
  /** Time-of-day window (e.g., '09:00-17:00') */
  timeWindow?: string;
  /** Target domain patterns (glob) */
  domains?: string[];
  /** User roles */
  roles?: string[];
}

export interface RiskScore {
  score: number; // 0-100
  level: 'low' | 'medium' | 'high' | 'critical';
  factors: string[];
  recommendation: 'allow' | 'require_approval' | 'deny';
}

// ============================================================================
// Knowledge Graph
// ============================================================================

export interface KnowledgeConfig {
  /** Enable automatic knowledge extraction from conversations */
  autoExtract?: boolean;
  /** Extract every N turns (default: 3) */
  extractionInterval?: number;
  /** Storage backend for the knowledge graph */
  storage?: KnowledgeStorage;
  /** Embedding provider */
  embeddings?: EmbeddingProvider;
}

export interface KnowledgeEntity {
  id: string;
  type: 'person' | 'company' | 'project' | 'topic' | 'preference' | 'rule';
  name: string;
  properties: Record<string, unknown>;
  embedding?: number[];
  createdAt: Date;
  updatedAt: Date;
}

export interface KnowledgeRelationship {
  id: string;
  sourceId: string;
  targetId: string;
  type: string;
  properties: Record<string, unknown>;
  /** When this fact became true in reality */
  validFrom: Date;
  /** When this fact stopped being true (null = still true) */
  validUntil: Date | null;
  /** When the system ingested this fact */
  createdAt: Date;
  /** When superseded by newer info (null = current) */
  expiredAt: Date | null;
}

export interface KnowledgeRule {
  id: string;
  scope: 'user' | 'team' | 'org' | 'system';
  rule: string;
  action: 'require_approval' | 'block' | 'notify' | 'flag' | 'prioritize';
  learnedFrom?: string; // episode ID if learned from conversation
  createdAt: Date;
}

export interface KnowledgeStorage {
  storeEntity(entity: KnowledgeEntity): Promise<void>;
  storeRelationship(rel: KnowledgeRelationship): Promise<void>;
  storeRule(rule: KnowledgeRule): Promise<void>;
  findEntities(query: string, opts?: { type?: string; limit?: number; asOf?: Date }): Promise<KnowledgeEntity[]>;
  findRelationships(entityId: string, opts?: { asOf?: Date }): Promise<KnowledgeRelationship[]>;
  findRules(opts?: { scope?: string; action?: string }): Promise<KnowledgeRule[]>;
}

export interface EmbeddingProvider {
  embed(text: string): Promise<number[]>;
  embedBatch(texts: string[]): Promise<number[][]>;
  dimensions: number;
}

// ============================================================================
// Identity
// ============================================================================

export interface IdentityConfig {
  /** Display name for the agent */
  displayName?: string;
  /** Personality description */
  personality?: string;
  /** Communication style preferences */
  communicationStyle?: Record<string, string>;
  /** Topics/actions the agent should not engage with */
  restrictions?: string[];
  /** Domain-specific knowledge context */
  domainKnowledge?: string;
  /** How the agent greets users */
  greetingStyle?: string;
}

// ============================================================================
// Multi-tenancy
// ============================================================================

export interface TenantContext {
  orgId: string;
  userId?: string;
  teamId?: string;
  roles?: string[];
  metadata?: Record<string, unknown>;
}

// ============================================================================
// Observability
// ============================================================================

export interface ObservabilityConfig {
  /** Event sink for structured events */
  eventSink?: EventSink;
  /** Enable audit logging */
  audit?: boolean;
  /** Token budget per org (monthly) */
  tokenBudget?: { maxTokens: number; warningThreshold?: number };
}

export interface EventSink {
  emit(event: ObservabilityEvent): void;
  flush?(): Promise<void>;
}

export interface ObservabilityEvent {
  type: string;
  timestamp: Date;
  traceId: string;
  sessionId: string;
  agentId: string;
  orgId?: string;
  userId?: string;
  data: Record<string, unknown>;
}

// ============================================================================
// Delegation (Graduated Autonomy)
// ============================================================================

export type DelegatedAgentMode = 'shadow' | 'live' | 'paused';

export interface DelegatedAgentConfig extends AgentConfig {
  /** Starting mode (default: shadow) */
  mode?: DelegatedAgentMode;
  /** Event sources this agent monitors */
  eventSources?: string[];
  /** Auto-generate behavioral tests from instructions */
  autoGenerateTests?: boolean;
}

export interface ShadowLogEntry {
  id: string;
  agentId: string;
  timestamp: Date;
  event: Record<string, unknown>;
  reasoning: string;
  simulatedActions: Array<{ toolName: string; input: Record<string, unknown> }>;
  approved?: boolean;
  reviewedBy?: string;
  reviewedAt?: Date;
}

export interface BehavioralTest {
  id: string;
  agentId: string;
  name: string;
  description: string;
  input: Record<string, unknown>;
  expectedBehavior: string;
  assertions: TestAssertion[];
}

export interface TestAssertion {
  type: 'tool_called' | 'tool_not_called' | 'output_contains' | 'output_matches' | 'custom';
  value: string | Record<string, unknown>;
}

// ============================================================================
// Model Provider (provider-agnostic)
// ============================================================================

export interface ModelProvider {
  id: string;
  /** Create a streaming completion */
  stream(request: ModelRequest): AsyncGenerator<ModelEvent>;
  /** Count tokens for messages */
  countTokens?(messages: Message[]): Promise<number>;
}

export interface ModelRequest {
  model: string;
  systemPrompt: string;
  messages: Message[];
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'required' | { name: string };
  maxTokens?: number;
  thinking?: { budgetTokens: number };
  outputSchema?: Record<string, unknown>;
  abortSignal?: AbortSignal;
}

export type ModelEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; thinking: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'message_complete'; inputTokens: number; outputTokens: number; stopReason: string }
  | { type: 'error'; error: Error };

// ============================================================================
// Storage Backend
// ============================================================================

export interface StorageBackend {
  /** Key-value operations */
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, ttl?: number): Promise<void>;
  delete(key: string): Promise<void>;
  /** Session/checkpoint operations */
  saveCheckpoint(sessionId: string, checkpoint: Checkpoint): Promise<void>;
  loadCheckpoint(sessionId: string): Promise<Checkpoint | null>;
}

export interface Checkpoint {
  sessionId: string;
  turn: number;
  messages: Message[];
  status: 'active' | 'interrupted' | 'completed' | 'crashed' | 'resumed';
  interruptData?: {
    toolName: string;
    toolInput: Record<string, unknown>;
    resumeToken: string;
    expiresAt: Date;
  };
  metadata: Record<string, unknown>;
  createdAt: Date;
}
