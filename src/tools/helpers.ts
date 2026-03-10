import type { ToolHandler, RunContext, ToolContext } from '../types.js';

/**
 * Define a tool with a clean API.
 *
 * @example
 * ```typescript
 * const weather = tool({
 *   description: 'Get weather for a city',
 *   inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
 *   execute: async ({ city }) => ({ temperature: 72 }),
 * })
 * ```
 */
export function tool(config: {
  description: string;
  inputSchema: Record<string, unknown>;
  needsApproval?: boolean | ((input: Record<string, unknown>, ctx: RunContext) => boolean | Promise<boolean>);
  execute: (input: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}): ToolHandler {
  return {
    description: config.description,
    inputSchema: config.inputSchema,
    needsApproval: config.needsApproval,
    execute: config.execute,
  };
}
