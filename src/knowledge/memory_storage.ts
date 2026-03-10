import type { KnowledgeEntity, KnowledgeRelationship, KnowledgeRule, KnowledgeStorage } from '../types.js';

/**
 * In-memory knowledge storage for development and testing.
 * Uses simple keyword matching for search.
 */
export class InMemoryKnowledgeStorage implements KnowledgeStorage {
  private entities = new Map<string, KnowledgeEntity>();
  private relationships = new Map<string, KnowledgeRelationship>();
  private rules = new Map<string, KnowledgeRule>();

  async storeEntity(entity: KnowledgeEntity): Promise<void> {
    this.entities.set(entity.id, entity);
  }

  async storeRelationship(rel: KnowledgeRelationship): Promise<void> {
    this.relationships.set(rel.id, rel);
  }

  async storeRule(rule: KnowledgeRule): Promise<void> {
    this.rules.set(rule.id, rule);
  }

  async findEntities(query: string, opts?: { type?: string; limit?: number; asOf?: Date }): Promise<KnowledgeEntity[]> {
    const queryLower = query.toLowerCase();
    const limit = opts?.limit ?? 10;

    return Array.from(this.entities.values())
      .filter(e => {
        if (opts?.type && e.type !== opts.type) return false;
        const searchable = `${e.name} ${JSON.stringify(e.properties)}`.toLowerCase();
        return searchable.includes(queryLower) || queryLower.split(/\s+/).some(w => searchable.includes(w));
      })
      .slice(0, limit);
  }

  async findRelationships(entityId: string, opts?: { asOf?: Date }): Promise<KnowledgeRelationship[]> {
    const asOf = opts?.asOf ?? new Date();
    return Array.from(this.relationships.values())
      .filter(r => {
        if (r.sourceId !== entityId && r.targetId !== entityId) return false;
        if (r.expiredAt && r.expiredAt <= asOf) return false;
        if (r.validFrom > asOf) return false;
        if (r.validUntil && r.validUntil <= asOf) return false;
        return true;
      });
  }

  async findRules(opts?: { scope?: string; action?: string }): Promise<KnowledgeRule[]> {
    return Array.from(this.rules.values())
      .filter(r => {
        if (opts?.scope && r.scope !== opts.scope) return false;
        if (opts?.action && r.action !== opts.action) return false;
        return true;
      });
  }
}
