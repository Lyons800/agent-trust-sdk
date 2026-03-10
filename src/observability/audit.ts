import type { EventSink, ObservabilityEvent, RunContext, ToolResult } from '../types.js';

/**
 * Structured audit logger for security decisions and tool executions.
 * Emits events to an EventSink for durable storage.
 */
export class AuditLogger {
  private sink: EventSink;
  private agentId: string;

  constructor(agentId: string, sink: EventSink) {
    this.agentId = agentId;
    this.sink = sink;
  }

  /** Log a security decision */
  logSecurityDecision(
    toolName: string,
    input: Record<string, unknown>,
    decision: { action: string; layer: string; reason?: string },
    context: RunContext,
  ): void {
    this.emit('security_decision', context, {
      toolName,
      input: this.sanitizeInput(input),
      action: decision.action,
      layer: decision.layer,
      reason: decision.reason,
    });
  }

  /** Log a tool execution */
  logToolExecution(
    toolName: string,
    input: Record<string, unknown>,
    result: ToolResult,
    durationMs: number,
    context: RunContext,
  ): void {
    this.emit('tool_execution', context, {
      toolName,
      input: this.sanitizeInput(input),
      isError: result.isError,
      durationMs,
      resultLength: result.content.length,
    });
  }

  /** Log an approval request */
  logApprovalRequest(
    toolName: string,
    input: Record<string, unknown>,
    reason: string,
    context: RunContext,
  ): void {
    this.emit('approval_request', context, {
      toolName,
      input: this.sanitizeInput(input),
      reason,
    });
  }

  /** Log an LLM call */
  logLlmCall(
    model: string,
    inputTokens: number,
    outputTokens: number,
    durationMs: number,
    context: RunContext,
  ): void {
    this.emit('llm_call', context, {
      model,
      inputTokens,
      outputTokens,
      durationMs,
    });
  }

  /** Log a context assembly */
  logContextAssembly(
    layers: string[],
    totalTokensEstimate: number,
    context: RunContext,
  ): void {
    this.emit('context_assembly', context, {
      layers,
      totalTokensEstimate,
    });
  }

  async flush(): Promise<void> {
    await this.sink.flush?.();
  }

  private emit(type: string, context: RunContext, data: Record<string, unknown>): void {
    const event: ObservabilityEvent = {
      type,
      timestamp: new Date(),
      traceId: context.traceId,
      sessionId: context.sessionId,
      agentId: this.agentId,
      orgId: context.tenant.orgId,
      userId: context.tenant.userId,
      data,
    };
    this.sink.emit(event);
  }

  /** Remove potentially sensitive fields from tool input before logging */
  private sanitizeInput(input: Record<string, unknown>): Record<string, unknown> {
    const sanitized = { ...input };
    const sensitiveKeys = ['password', 'token', 'secret', 'apiKey', 'api_key', 'authorization', 'credential'];
    for (const key of Object.keys(sanitized)) {
      if (sensitiveKeys.some(s => key.toLowerCase().includes(s))) {
        sanitized[key] = '[REDACTED]';
      }
    }
    return sanitized;
  }
}
