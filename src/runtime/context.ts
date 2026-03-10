import type { AgentConfig, RunContext, Message, KnowledgeConfig } from '../types.js';
import { IdentityManager } from '../identity/manager.js';
import { KnowledgeGraph } from '../knowledge/graph.js';

/**
 * Assembles the system prompt from 5 layers:
 * 1. Base instructions
 * 2. Identity (personality, style, restrictions)
 * 3. Knowledge graph context (entities, rules)
 * 4. Security rules (active policies, constraints)
 * 5. Dynamic context (prepareStep additions)
 */
export class ContextBuilder {
  private config: AgentConfig;
  private identityManager?: IdentityManager;
  private knowledgeGraph?: KnowledgeGraph;

  constructor(config: AgentConfig) {
    this.config = config;

    if (config.identity) {
      this.identityManager = new IdentityManager(config.identity);
    }

    if (config.knowledge?.storage) {
      this.knowledgeGraph = new KnowledgeGraph(config.knowledge.storage);
    } else if (config.knowledge?.autoExtract) {
      this.knowledgeGraph = new KnowledgeGraph();
    }
  }

  getIdentityManager(): IdentityManager | undefined {
    return this.identityManager;
  }

  getKnowledgeGraph(): KnowledgeGraph | undefined {
    return this.knowledgeGraph;
  }

  /** Build the full system prompt for a given context */
  async build(context: RunContext, opts?: { query?: string; systemSuffix?: string }): Promise<string> {
    const parts: string[] = [];

    // Layer 1: Base instructions
    const instructions = typeof this.config.instructions === 'function'
      ? await this.config.instructions(context)
      : this.config.instructions;
    parts.push(instructions);

    // Layer 2: Identity
    if (this.identityManager) {
      const identityPrompt = this.identityManager.toSystemPrompt(context.tenant.userId);
      if (identityPrompt) {
        parts.push('\n# Identity\n' + identityPrompt);
      }
    }

    // Layer 3: Knowledge graph context
    if (this.knowledgeGraph && opts?.query) {
      const knowledgeContext = await this.knowledgeGraph.getContext(opts.query, { maxTokens: 2000 });
      if (knowledgeContext) {
        parts.push('\n# Relevant Knowledge\n' + knowledgeContext);
      }
    }

    // Layer 4: Security context
    if (this.config.security) {
      const securityContext = this.buildSecurityContext();
      if (securityContext) {
        parts.push('\n# Security Constraints\n' + securityContext);
      }
    }

    // Layer 5: Dynamic context
    if (opts?.systemSuffix) {
      parts.push('\n' + opts.systemSuffix);
    }

    return parts.join('\n');
  }

  private buildSecurityContext(): string {
    const parts: string[] = [];
    const security = this.config.security;
    if (!security) return '';

    if (security.defaultAutonomy === 'approve_always') {
      parts.push('- All tool uses require human approval before execution.');
    }

    if (security.policies?.length) {
      const denyPolicies = security.policies.filter(p => p.effect === 'deny');
      if (denyPolicies.length > 0) {
        parts.push('Blocked actions:');
        for (const p of denyPolicies) {
          parts.push(`- ${p.name}: ${p.reason ?? 'No reason given'}`);
        }
      }
    }

    return parts.join('\n');
  }
}
