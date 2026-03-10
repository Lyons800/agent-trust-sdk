import type { KnowledgeEntity, KnowledgeRelationship, KnowledgeRule, KnowledgeStorage } from '../types.js';
import { InMemoryKnowledgeStorage } from './memory_storage.js';

/**
 * Knowledge graph with bi-temporal relationships and learned rules.
 * Supports point-in-time queries and automatic rule enforcement in the security pipeline.
 */
export class KnowledgeGraph {
  private storage: KnowledgeStorage;

  constructor(storage?: KnowledgeStorage) {
    this.storage = storage ?? new InMemoryKnowledgeStorage();
  }

  // ==========================================================================
  // Entity operations
  // ==========================================================================

  async addEntity(entity: Omit<KnowledgeEntity, 'createdAt' | 'updatedAt'>): Promise<KnowledgeEntity> {
    const full: KnowledgeEntity = {
      ...entity,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await this.storage.storeEntity(full);
    return full;
  }

  async findEntities(query: string, opts?: { type?: string; limit?: number; asOf?: Date }): Promise<KnowledgeEntity[]> {
    return this.storage.findEntities(query, opts);
  }

  // ==========================================================================
  // Relationship operations (bi-temporal)
  // ==========================================================================

  async addRelationship(rel: Omit<KnowledgeRelationship, 'createdAt' | 'expiredAt'>): Promise<KnowledgeRelationship> {
    const full: KnowledgeRelationship = {
      ...rel,
      createdAt: new Date(),
      expiredAt: null,
    };
    await this.storage.storeRelationship(full);
    return full;
  }

  async findRelationships(entityId: string, opts?: { asOf?: Date }): Promise<KnowledgeRelationship[]> {
    return this.storage.findRelationships(entityId, opts);
  }

  // ==========================================================================
  // Rules (learned behavioral constraints)
  // ==========================================================================

  async learnRule(rule: Omit<KnowledgeRule, 'id' | 'createdAt'>, learnedFromEpisodeId?: string): Promise<KnowledgeRule> {
    const full: KnowledgeRule = {
      ...rule,
      id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      learnedFrom: learnedFromEpisodeId,
      createdAt: new Date(),
    };
    await this.storage.storeRule(full);
    return full;
  }

  async getRules(opts?: { scope?: string; action?: string }): Promise<KnowledgeRule[]> {
    return this.storage.findRules(opts);
  }

  // ==========================================================================
  // Context assembly
  // ==========================================================================

  /** Get formatted knowledge for injection into system prompt */
  async getContext(query: string, opts?: { maxTokens?: number }): Promise<string> {
    const [entities, rules] = await Promise.all([
      this.findEntities(query, { limit: 10 }),
      this.getRules(),
    ]);

    const parts: string[] = [];

    if (rules.length > 0) {
      parts.push('## Active Rules');
      for (const rule of rules) {
        parts.push(`- [${rule.action}] ${rule.rule}`);
      }
    }

    if (entities.length > 0) {
      parts.push('## Known Entities');
      for (const entity of entities) {
        const props = Object.entries(entity.properties).map(([k, v]) => `${k}: ${v}`).join(', ');
        parts.push(`- ${entity.name} (${entity.type})${props ? `: ${props}` : ''}`);
      }
    }

    const text = parts.join('\n');

    // Rough token limit
    if (opts?.maxTokens) {
      const estimatedTokens = Math.ceil(text.length / 4);
      if (estimatedTokens > opts.maxTokens) {
        return text.slice(0, opts.maxTokens * 4);
      }
    }

    return text;
  }
}
