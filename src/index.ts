/**
 * @agent-trust/sdk
 *
 * Production-grade agent SDK with built-in trust, security, and graduated autonomy.
 *
 * @example Simple agent
 * ```typescript
 * import { Agent, tool } from '@agent-trust/sdk'
 *
 * const agent = new Agent({
 *   id: 'assistant',
 *   model: 'anthropic/claude-sonnet-4.5',
 *   instructions: 'You are a helpful assistant.',
 *   tools: {
 *     weather: tool({
 *       description: 'Get the weather for a location',
 *       inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
 *       execute: async ({ city }) => ({ temperature: 72, conditions: 'sunny' }),
 *     }),
 *   },
 * })
 *
 * const result = await agent.run('What is the weather in SF?')
 * console.log(result.text)
 * ```
 *
 * @example With security pipeline
 * ```typescript
 * const agent = new Agent({
 *   id: 'secure-agent',
 *   model: 'anthropic/claude-sonnet-4.5',
 *   instructions: 'You are a secure assistant.',
 *   tools: { sendEmail, deleteFile, readFile },
 *   security: {
 *     defaultAutonomy: 'auto',
 *     toolAutonomy: {
 *       'delete*': 'approve_always',
 *       'send*': 'approve_always',
 *       'read*': 'auto',
 *     },
 *     policies: [{
 *       id: 'no-delete-prod',
 *       name: 'Block deletions in production',
 *       priority: 100,
 *       scope: 'system',
 *       conditions: { tools: ['delete*'] },
 *       effect: 'deny',
 *       reason: 'Deletions are not allowed in production',
 *     }],
 *     riskScoring: true,
 *   },
 * })
 * ```
 *
 * @example Streaming with events
 * ```typescript
 * for await (const event of agent.stream('Analyze this data')) {
 *   switch (event.type) {
 *     case 'text_delta':
 *       process.stdout.write(event.text)
 *       break
 *     case 'tool_start':
 *       console.log(`Using tool: ${event.toolName}`)
 *       break
 *     case 'approval_required':
 *       // Handle HITL approval
 *       break
 *     case 'complete':
 *       console.log(`Done in ${event.turns} turns`)
 *       break
 *   }
 * }
 * ```
 *
 * @example Graduated autonomy (shadow → live)
 * ```typescript
 * import { DelegationManager } from '@agent-trust/sdk/delegation'
 *
 * const manager = new DelegationManager()
 *
 * // Create agent in shadow mode (default)
 * const delegated = await manager.create({
 *   id: 'email-triage',
 *   instructions: 'Triage incoming emails using GTD methodology',
 *   model: 'anthropic/claude-sonnet-4.5',
 *   tools: { labelEmail, archiveEmail, flagEmail },
 * })
 *
 * // Review what it would have done
 * const shadowLog = manager.getShadowLog('email-triage')
 *
 * // Promote to live after review
 * await manager.promote('email-triage')
 * ```
 */

// Core types
export type {
  // Messages
  Message,
  ContentBlock,
  TextContent,
  ImageContent,
  ToolUseContent,
  ToolResultContent,
  ThinkingContent,

  // Tools
  ToolDefinition,
  ToolUse,
  ToolResult,
  ToolHandler,
  ToolProvider,
  ToolContext,

  // Events
  AgentEvent,

  // Configuration
  AgentConfig,
  RunContext,
  StopCondition,
  StopConditionState,
  StepInfo,
  PrepareStepFn,
  PrepareStepResult,

  // Hooks
  AgentHooks,
  PreToolUseHook,
  PreToolUseResult,
  PostToolUseHook,
  PostTurnHook,
  PreLlmCallHook,
  OnCompleteHook,
  OnErrorHook,

  // Security
  SecurityConfig,
  PolicyRule,
  PolicyCondition,
  RiskScore,
  AutonomyLevel,

  // Knowledge
  KnowledgeConfig,
  KnowledgeEntity,
  KnowledgeRelationship,
  KnowledgeRule,
  KnowledgeStorage,
  EmbeddingProvider,

  // Identity
  IdentityConfig,

  // Multi-tenancy
  TenantContext,

  // Observability
  ObservabilityConfig,
  EventSink,
  ObservabilityEvent,

  // Delegation
  DelegatedAgentConfig,
  DelegatedAgentMode,
  ShadowLogEntry,
  BehavioralTest,
  TestAssertion,

  // Model
  ModelProvider,
  ModelRequest,
  ModelEvent,

  // Storage
  StorageBackend,
  Checkpoint,
} from './types.js';

// Agent (primary API)
export { Agent } from './runtime/agent.js';
export type { RunResult, RunOptions } from './runtime/agent.js';

// Tool helper
export { tool } from './tools/helpers.js';

// Built-in stop conditions
export { stepCountIs, budgetExceeds, toolCalled } from './runtime/conditions.js';

// Providers
export { AnthropicProvider } from './providers/anthropic.js';
export { OpenAIProvider } from './providers/openai.js';
export { resolveModel } from './providers/resolver.js';
