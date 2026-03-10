import type {
  AgentConfig,
  AgentEvent,
  Message,
  ModelEvent,
  ToolUse,
  ToolResult,
  ToolDefinition,
  RunContext,
  ToolContext,
  StopConditionState,
  StepInfo,
  ContentBlock,
  ToolUseContent,
  ToolResultContent,
  TextContent,
} from '../types.js';
import { resolveModel } from '../providers/resolver.js';
import { ToolRegistry } from '../tools/registry.js';
import { SecurityPipeline } from '../security/hooks.js';
import { ContextBuilder } from './context.js';
import { AuditLogger } from '../observability/audit.js';
import { ConsoleEventSink } from '../observability/event_sink.js';

export interface LoopOptions {
  /** Initial user message */
  input: string | Message[];
  /** Run context for dependency injection */
  context: RunContext;
  /** Tool registry */
  registry: ToolRegistry;
  /** Context builder */
  contextBuilder: ContextBuilder;
  /** Security pipeline */
  security?: SecurityPipeline;
  /** Audit logger */
  audit?: AuditLogger;
  /** Existing messages (for resume) */
  existingMessages?: Message[];
  /** Abort signal */
  abortSignal?: AbortSignal;
}

/**
 * Core agent loop implemented as an AsyncGenerator.
 *
 * Each iteration:
 * 1. Assemble context (system prompt + messages)
 * 2. Call LLM with streaming
 * 3. Process tool calls through security pipeline
 * 4. Execute approved tools
 * 5. Check stop conditions
 * 6. Yield events throughout
 */
export async function* agentLoop(
  config: AgentConfig,
  options: LoopOptions,
): AsyncGenerator<AgentEvent> {
  const { context, registry, contextBuilder, security, abortSignal } = options;
  const maxTurns = config.maxTurns ?? 25;
  const stopConditions = Array.isArray(config.stopWhen)
    ? config.stopWhen
    : config.stopWhen
      ? [config.stopWhen]
      : [];

  // Build initial messages
  const messages: Message[] = options.existingMessages
    ? [...options.existingMessages]
    : [];

  // Add user input
  if (typeof options.input === 'string') {
    messages.push({ role: 'user', content: options.input });
  } else {
    messages.push(...options.input);
  }

  const steps: StepInfo[] = [];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let finalText = '';

  for (let turn = 1; turn <= maxTurns; turn++) {
    if (abortSignal?.aborted) break;
    context.turn = turn;

    // Determine model for this step
    let modelStr = typeof config.model === 'function'
      ? await config.model(context)
      : config.model;

    // Get active tools
    let activeToolDefs = registry.getToolDefinitions();
    let systemSuffix: string | undefined;
    let toolChoice: 'auto' | 'required' | { name: string } | undefined;

    // Run prepareStep hook
    if (config.prepareStep) {
      const stepResult = await config.prepareStep({
        turn,
        messages,
        steps,
        context,
      });
      if (stepResult) {
        if (stepResult.model) modelStr = stepResult.model;
        if (stepResult.activeTools) {
          activeToolDefs = registry.getToolDefinitions(stepResult.activeTools);
        }
        if (stepResult.systemSuffix) systemSuffix = stepResult.systemSuffix;
        if (stepResult.toolChoice) toolChoice = stepResult.toolChoice;
        if (stepResult.messages) {
          messages.length = 0;
          messages.push(...stepResult.messages);
        }
      }
    }

    // Build system prompt
    const lastUserMsg = messages.filter(m => m.role === 'user').pop();
    const query = typeof lastUserMsg?.content === 'string'
      ? lastUserMsg.content
      : undefined;

    const systemPrompt = await contextBuilder.build(context, { query, systemSuffix });

    // Resolve model provider
    const { provider, modelId } = resolveModel(modelStr);

    // Run preLlmCall hooks
    let processedMessages = messages;
    let processedTools = activeToolDefs;
    if (config.hooks?.preLlmCall) {
      const hooks = Array.isArray(config.hooks.preLlmCall)
        ? config.hooks.preLlmCall
        : [config.hooks.preLlmCall];
      for (const hook of hooks) {
        const result = await hook({ messages: processedMessages, tools: processedTools, context });
        if (result) {
          if (result.messages) processedMessages = result.messages;
          if (result.tools) processedTools = result.tools;
        }
      }
    }

    // Call LLM
    const llmStart = Date.now();
    const toolUses: ToolUse[] = [];
    let turnText = '';
    let turnInputTokens = 0;
    let turnOutputTokens = 0;
    let stopReason = 'end_turn';

    const thinkingConfig = config.thinking
      ? { budgetTokens: typeof config.thinking === 'object' ? config.thinking.budgetTokens : 10000 }
      : undefined;

    for await (const event of provider.stream({
      model: modelId,
      systemPrompt,
      messages: processedMessages,
      tools: processedTools.length > 0 ? processedTools : undefined,
      toolChoice: toolChoice as 'auto' | 'required' | { name: string } | undefined,
      maxTokens: 8192,
      thinking: thinkingConfig,
      abortSignal,
    })) {
      switch (event.type) {
        case 'text_delta':
          turnText += event.text;
          yield { type: 'text_delta', text: event.text };
          break;
        case 'thinking_delta':
          yield { type: 'thinking', thinking: event.thinking };
          break;
        case 'tool_use':
          toolUses.push({ id: event.id, name: event.name, input: event.input });
          break;
        case 'message_complete':
          turnInputTokens = event.inputTokens;
          turnOutputTokens = event.outputTokens;
          stopReason = event.stopReason;
          break;
        case 'error':
          yield { type: 'error', error: event.error, recoverable: false };
          return;
      }
    }

    const llmDurationMs = Date.now() - llmStart;
    totalInputTokens += turnInputTokens;
    totalOutputTokens += turnOutputTokens;
    context.usage.inputTokens = totalInputTokens;
    context.usage.outputTokens = totalOutputTokens;

    // Log LLM call
    options.audit?.logLlmCall(modelId, turnInputTokens, turnOutputTokens, llmDurationMs, context);

    // If no tool calls, we're done with this turn
    if (toolUses.length === 0) {
      finalText = turnText;

      const stepInfo: StepInfo = {
        turn,
        toolCalls: [],
        inputTokens: turnInputTokens,
        outputTokens: turnOutputTokens,
      };
      steps.push(stepInfo);

      yield {
        type: 'turn_complete',
        turn,
        inputTokens: turnInputTokens,
        outputTokens: turnOutputTokens,
      };

      // Run postTurn hooks
      await runPostTurnHooks(config, turn, messages, context);

      // No more tool calls = conversation complete
      break;
    }

    // Process tool calls
    const assistantContent: ContentBlock[] = [];
    if (turnText) {
      assistantContent.push({ type: 'text', text: turnText } as TextContent);
    }
    for (const tu of toolUses) {
      assistantContent.push({
        type: 'tool_use',
        id: tu.id,
        name: tu.name,
        input: tu.input,
      } as ToolUseContent);
    }
    messages.push({ role: 'assistant', content: assistantContent });

    const toolResults: ContentBlock[] = [];
    const stepToolCalls: StepInfo['toolCalls'] = [];

    for (const toolUse of toolUses) {
      if (abortSignal?.aborted) break;

      // Security check
      if (security) {
        const handler = registry.getHandler(toolUse.name);
        const decision = await security.evaluate(toolUse.name, toolUse.input, context, {
          needsApproval: handler?.needsApproval,
        });

        options.audit?.logSecurityDecision(toolUse.name, toolUse.input, decision, context);

        if (decision.action === 'deny') {
          yield { type: 'tool_blocked', toolUseId: toolUse.id, toolName: toolUse.name, reason: decision.reason ?? 'Denied' };
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: `Error: Tool blocked by security policy: ${decision.reason}`,
            is_error: true,
          } as ToolResultContent);
          continue;
        }

        if (decision.action === 'require_approval') {
          const resumeToken = `resume_${toolUse.id}_${Date.now()}`;
          yield {
            type: 'approval_required',
            toolUseId: toolUse.id,
            toolName: toolUse.name,
            input: toolUse.input,
            resumeToken,
          };
          options.audit?.logApprovalRequest(toolUse.name, toolUse.input, decision.reason ?? '', context);
          // For now, treat approval_required as a block — the caller should use resume()
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: 'Awaiting human approval. Action has been paused.',
            is_error: true,
          } as ToolResultContent);
          continue;
        }

        if (decision.action === 'shadow') {
          yield { type: 'tool_blocked', toolUseId: toolUse.id, toolName: toolUse.name, reason: 'Shadow mode — action logged but not executed' };
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: 'Tool execution simulated (shadow mode).',
            is_error: false,
          } as ToolResultContent);
          continue;
        }
      }

      // Execute tool
      yield { type: 'tool_start', toolUseId: toolUse.id, toolName: toolUse.name, input: toolUse.input };

      const toolContext: ToolContext = {
        ...context,
        toolUseId: toolUse.id,
        toolName: toolUse.name,
        abortSignal: abortSignal ?? new AbortController().signal,
      };

      // Run preToolUse hooks
      let shouldExecute = true;
      let modifiedInput = toolUse.input;
      if (config.hooks?.preToolUse) {
        const hooks = Array.isArray(config.hooks.preToolUse)
          ? config.hooks.preToolUse
          : [config.hooks.preToolUse];
        for (const hook of hooks) {
          const result = await hook({ toolName: toolUse.name, input: modifiedInput, context });
          if (result.action === 'deny') {
            yield { type: 'tool_blocked', toolUseId: toolUse.id, toolName: toolUse.name, reason: result.reason };
            toolResults.push({
              type: 'tool_result',
              tool_use_id: toolUse.id,
              content: `Error: Blocked by hook: ${result.reason}`,
              is_error: true,
            } as ToolResultContent);
            shouldExecute = false;
            break;
          }
          if (result.action === 'require_approval') {
            yield {
              type: 'approval_required',
              toolUseId: toolUse.id,
              toolName: toolUse.name,
              input: modifiedInput,
              resumeToken: `resume_${toolUse.id}_${Date.now()}`,
            };
            toolResults.push({
              type: 'tool_result',
              tool_use_id: toolUse.id,
              content: 'Awaiting approval.',
              is_error: true,
            } as ToolResultContent);
            shouldExecute = false;
            break;
          }
          if ('modifiedInput' in result && result.modifiedInput) {
            modifiedInput = result.modifiedInput;
          }
        }
      }

      if (!shouldExecute) continue;

      const toolStart = Date.now();
      const result = await registry.execute(
        { id: toolUse.id, name: toolUse.name, input: modifiedInput },
        toolContext,
      );
      const toolDurationMs = Date.now() - toolStart;

      options.audit?.logToolExecution(toolUse.name, modifiedInput, result, toolDurationMs, context);

      yield { type: 'tool_end', toolUseId: toolUse.id, toolName: toolUse.name, result };

      toolResults.push({
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: result.content,
        is_error: result.isError,
      } as ToolResultContent);

      stepToolCalls.push({ name: toolUse.name, input: modifiedInput, result: result.content });

      // Run postToolUse hooks
      if (config.hooks?.postToolUse) {
        const hooks = Array.isArray(config.hooks.postToolUse)
          ? config.hooks.postToolUse
          : [config.hooks.postToolUse];
        for (const hook of hooks) {
          await hook({ toolName: toolUse.name, input: modifiedInput, result, context });
        }
      }
    }

    // Add tool results to messages
    messages.push({ role: 'user', content: toolResults });

    const stepInfo: StepInfo = {
      turn,
      toolCalls: stepToolCalls,
      inputTokens: turnInputTokens,
      outputTokens: turnOutputTokens,
    };
    steps.push(stepInfo);

    yield {
      type: 'turn_complete',
      turn,
      inputTokens: turnInputTokens,
      outputTokens: turnOutputTokens,
    };

    // Run postTurn hooks
    await runPostTurnHooks(config, turn, messages, context);

    // Check stop conditions
    const state: StopConditionState = {
      turn,
      totalInputTokens,
      totalOutputTokens,
      totalCostUsd: context.usage.costUsd,
      lastToolCall: stepToolCalls.length > 0
        ? stepToolCalls[stepToolCalls.length - 1]
        : undefined,
      steps,
    };

    for (const condition of stopConditions) {
      if (await condition(state)) {
        yield {
          type: 'complete',
          turns: turn,
          totalInputTokens,
          totalOutputTokens,
          finalText,
        };
        return;
      }
    }
  }

  // Complete event
  yield {
    type: 'complete',
    turns: context.turn,
    totalInputTokens,
    totalOutputTokens,
    finalText,
  };

  // Run onComplete hooks
  if (config.hooks?.onComplete) {
    const hooks = Array.isArray(config.hooks.onComplete)
      ? config.hooks.onComplete
      : [config.hooks.onComplete];
    for (const hook of hooks) {
      await hook({ turns: context.turn, finalText, context });
    }
  }
}

async function runPostTurnHooks(
  config: AgentConfig,
  turn: number,
  messages: Message[],
  context: RunContext,
): Promise<void> {
  if (!config.hooks?.postTurn) return;
  const hooks = Array.isArray(config.hooks.postTurn)
    ? config.hooks.postTurn
    : [config.hooks.postTurn];
  for (const hook of hooks) {
    await hook({ turn, messages, context });
  }
}
