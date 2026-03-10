import type { Message, ModelProvider, KnowledgeEntity, KnowledgeRelationship } from '../types.js';

interface ExtractionResult {
  entities: Array<Omit<KnowledgeEntity, 'createdAt' | 'updatedAt'>>;
  relationships: Array<Omit<KnowledgeRelationship, 'createdAt' | 'expiredAt'>>;
  preferences: Array<{ key: string; value: string }>;
}

/**
 * Extracts entities, relationships, and preferences from conversation messages
 * using LLM structured output.
 */
export class ExtractionPipeline {
  private provider: ModelProvider;
  private model: string;

  constructor(provider: ModelProvider, model: string) {
    this.provider = provider;
    this.model = model;
  }

  /** Extract knowledge from a set of messages */
  async extract(messages: Message[]): Promise<ExtractionResult> {
    const conversationText = messages
      .map(m => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
      .join('\n');

    const prompt = `Extract structured knowledge from this conversation. Return a JSON object with:
- "entities": array of { id, type (person|company|project|topic|preference|rule), name, properties }
- "relationships": array of { id, sourceId, targetId, type, properties, validFrom (ISO date) }
- "preferences": array of { key, value }

Only extract REAL named entities (people, companies, projects). Skip abstract concepts.
Only extract relationships that are explicitly stated or strongly implied.
Extract behavioral preferences and workflow patterns.

Conversation:
${conversationText}

Return valid JSON only.`;

    let fullText = '';
    for await (const event of this.provider.stream({
      model: this.model,
      systemPrompt: 'You extract structured knowledge from conversations. Return only valid JSON.',
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 4096,
    })) {
      if (event.type === 'text_delta') fullText += event.text;
    }

    try {
      // Extract JSON from response (might have markdown fences)
      const jsonMatch = fullText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { entities: [], relationships: [], preferences: [] };
      return JSON.parse(jsonMatch[0]) as ExtractionResult;
    } catch {
      return { entities: [], relationships: [], preferences: [] };
    }
  }
}
