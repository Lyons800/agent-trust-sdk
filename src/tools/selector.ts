import type { ToolDefinition, ToolHandler } from '../types.js';
import type { ToolRegistry } from './registry.js';

export type ToolTier = 'core' | 'task' | 'extended';

interface TierConfig {
  core: string[];
  task: Record<string, string[]>;
  extended: string[];
}

/**
 * Tiered tool selector that prevents context bloat.
 *
 * - CORE: Always loaded (essential tools)
 * - TASK: Loaded based on session type (e.g., 'slack' → slack tools)
 * - EXTENDED: Discovered on-demand via tool_search meta-tool
 */
export class ToolSelector {
  private registry: ToolRegistry;
  private tiers: TierConfig;
  private loadedExtended = new Set<string>();
  private sessionType: string | null = null;

  constructor(registry: ToolRegistry, tiers?: Partial<TierConfig>) {
    this.registry = registry;
    this.tiers = {
      core: tiers?.core ?? [],
      task: tiers?.task ?? {},
      extended: tiers?.extended ?? [],
    };
  }

  /** Set the session type for task-tier selection */
  setSessionType(type: string): void {
    this.sessionType = type;
  }

  /** Mark an extended tool as loaded */
  loadExtendedTool(name: string): void {
    this.loadedExtended.add(name);
  }

  /** Get tool definitions for the current context */
  getActiveToolDefinitions(): ToolDefinition[] {
    const activeNames = new Set<string>();

    // Core tier: always loaded
    for (const name of this.tiers.core) {
      if (this.registry.has(name)) activeNames.add(name);
    }

    // Task tier: based on session type
    if (this.sessionType && this.tiers.task[this.sessionType]) {
      for (const name of this.tiers.task[this.sessionType]!) {
        if (this.registry.has(name)) activeNames.add(name);
      }
    }

    // Extended tier: only tools that have been discovered
    for (const name of this.loadedExtended) {
      if (this.registry.has(name)) activeNames.add(name);
    }

    // Always include the tool_search meta-tool if there are undiscovered tools
    if (this.tiers.extended.some(n => !activeNames.has(n))) {
      activeNames.add('tool_search');
    }

    return this.registry.getToolDefinitions(Array.from(activeNames));
  }

  /** Search extended tools by keyword (the tool_search implementation) */
  searchTools(query: string): Array<{ name: string; description: string; score: number }> {
    const queryLower = query.toLowerCase();
    const results: Array<{ name: string; description: string; score: number }> = [];

    for (const name of this.tiers.extended) {
      if (this.loadedExtended.has(name)) continue; // Already loaded
      const handler = this.registry.getHandler(name);
      if (!handler) continue;

      let score = 0;
      const nameLower = name.toLowerCase();
      const descLower = handler.description.toLowerCase();

      // Scoring: exact name match > name contains > description contains
      if (nameLower === queryLower) score += 100;
      else if (nameLower.includes(queryLower)) score += 50;
      if (descLower.includes(queryLower)) score += 10;

      // Also check individual query words
      const words = queryLower.split(/\s+/);
      for (const word of words) {
        if (nameLower.includes(word)) score += 20;
        if (descLower.includes(word)) score += 5;
      }

      if (score > 0) {
        results.push({ name, description: handler.description, score });
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, 10);
  }

  /** Create the tool_search meta-tool handler */
  createToolSearchHandler(): ToolHandler {
    return {
      description: 'Search for additional tools by keyword. Use when you need a capability not in your current tool set.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Search query for tools' } },
        required: ['query'],
      },
      execute: async (input) => {
        const query = input.query as string;
        const results = this.searchTools(query);

        // Auto-load discovered tools
        for (const r of results) {
          this.loadedExtended.add(r.name);
        }

        if (results.length === 0) {
          return { message: 'No matching tools found.', query };
        }

        return {
          message: `Found ${results.length} tools. They are now available for use.`,
          tools: results.map(r => ({ name: r.name, description: r.description })),
        };
      },
    };
  }
}
