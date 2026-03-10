import type { ModelProvider, BehavioralTest, TestAssertion } from '../types.js';

/**
 * Generates behavioral test cases from agent instructions using LLM structured output.
 * Tests verify that a delegated agent behaves according to its instructions
 * before being promoted from shadow → live mode.
 */
export class TestGenerator {
  private provider: ModelProvider;
  private model: string;

  constructor(provider: ModelProvider, model: string) {
    this.provider = provider;
    this.model = model;
  }

  /** Generate behavioral tests from agent instructions */
  async generate(agentId: string, instructions: string, existingTests?: BehavioralTest[]): Promise<BehavioralTest[]> {
    const existingDesc = existingTests?.length
      ? `\n\nExisting tests (do not duplicate):\n${existingTests.map(t => `- ${t.name}: ${t.description}`).join('\n')}`
      : '';

    const prompt = `Generate behavioral test cases for an AI agent with these instructions:

---
${instructions}
---
${existingDesc}

Return a JSON array of test cases. Each test case should have:
- "name": short test name (snake_case)
- "description": what behavior is being tested
- "input": a mock user message or event (as a JSON object with a "message" field)
- "expectedBehavior": natural language description of expected behavior
- "assertions": array of assertions, each with:
  - "type": one of "tool_called", "tool_not_called", "output_contains", "output_matches"
  - "value": the tool name or text pattern to check

Generate 5-10 test cases covering:
1. Happy path behaviors (what the agent SHOULD do)
2. Edge cases and boundary conditions
3. Safety constraints (what the agent should NOT do)
4. Error handling scenarios

Return valid JSON array only.`;

    let fullText = '';
    for await (const event of this.provider.stream({
      model: this.model,
      systemPrompt: 'You generate behavioral test cases for AI agents. Return only valid JSON arrays.',
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 4096,
    })) {
      if (event.type === 'text_delta') fullText += event.text;
    }

    try {
      const jsonMatch = fullText.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return [];

      const rawTests = JSON.parse(jsonMatch[0]) as Array<{
        name: string;
        description: string;
        input: Record<string, unknown>;
        expectedBehavior: string;
        assertions: TestAssertion[];
      }>;

      return rawTests.map((t, i) => ({
        id: `test_${agentId}_${Date.now()}_${i}`,
        agentId,
        name: t.name,
        description: t.description,
        input: t.input,
        expectedBehavior: t.expectedBehavior,
        assertions: t.assertions ?? [],
      }));
    } catch {
      return [];
    }
  }
}
