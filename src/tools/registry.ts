import type { ToolHandler, ToolProvider, ToolDefinition, ToolUse, ToolResult, ToolContext } from '../types.js';

/**
 * Central registry for tools and tool providers.
 * Indexes tools for O(1) lookup and manages provider lifecycle.
 */
export class ToolRegistry {
  private tools = new Map<string, { handler: ToolHandler; providerName?: string }>();
  private providers = new Map<string, ToolProvider>();

  /** Register a single tool */
  registerTool(name: string, handler: ToolHandler): void {
    this.tools.set(name, { handler });
  }

  /** Register multiple tools from a Record */
  registerTools(tools: Record<string, ToolHandler>): void {
    for (const [name, handler] of Object.entries(tools)) {
      this.registerTool(name, handler);
    }
  }

  /** Register a tool provider (grouped tools) */
  registerProvider(provider: ToolProvider): void {
    this.providers.set(provider.name, provider);
    this.indexProvider(provider);
  }

  /** Re-index a provider's tools (after availability changes) */
  refreshProvider(name: string): void {
    const provider = this.providers.get(name);
    if (!provider) return;
    // Remove old tools from this provider
    for (const [toolName, entry] of this.tools) {
      if (entry.providerName === name) this.tools.delete(toolName);
    }
    this.indexProvider(provider);
  }

  /** Get tool definitions for the LLM */
  getToolDefinitions(names?: string[]): ToolDefinition[] {
    const entries = names
      ? names.map(n => [n, this.tools.get(n)] as const).filter(([, e]) => e)
      : Array.from(this.tools.entries());

    return entries.map(([name, entry]) => ({
      name,
      description: entry!.handler.description,
      inputSchema: normalizeSchema(entry!.handler.inputSchema),
    }));
  }

  /** Execute a tool by name */
  async execute(toolUse: ToolUse, context: ToolContext): Promise<ToolResult> {
    const entry = this.tools.get(toolUse.name);
    if (!entry) {
      return { toolUseId: toolUse.id, content: `Error: Unknown tool "${toolUse.name}"`, isError: true };
    }

    try {
      const result = await entry.handler.execute(toolUse.input, context);
      const content = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      return { toolUseId: toolUse.id, content, isError: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { toolUseId: toolUse.id, content: `Error: ${message}`, isError: true };
    }
  }

  /** Get a tool handler by name */
  getHandler(name: string): ToolHandler | undefined {
    return this.tools.get(name)?.handler;
  }

  /** Check if a tool exists */
  has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Get all registered tool names */
  getToolNames(): string[] {
    return Array.from(this.tools.keys());
  }

  private indexProvider(provider: ToolProvider): void {
    if (!provider.isAvailable()) return;
    const tools = provider.getTools();
    for (const [name, handler] of Object.entries(tools)) {
      this.tools.set(name, { handler, providerName: provider.name });
    }
  }
}

function normalizeSchema(schema: Record<string, unknown>): ToolDefinition['inputSchema'] {
  return {
    type: 'object',
    properties: (schema.properties as Record<string, unknown>) ?? {},
    required: Array.isArray(schema.required) ? schema.required : undefined,
  };
}
