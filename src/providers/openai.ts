import OpenAI from 'openai';
import type { ModelProvider, ModelRequest, ModelEvent, Message } from '../types.js';

export class OpenAIProvider implements ModelProvider {
  id = 'openai';
  private client: OpenAI;

  constructor(opts?: { apiKey?: string; baseURL?: string }) {
    this.client = new OpenAI({ apiKey: opts?.apiKey, baseURL: opts?.baseURL });
  }

  async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
    const messages = this.toOpenAIMessages(request.systemPrompt, request.messages);
    const tools = request.tools?.map(t => ({
      type: 'function' as const,
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));

    const stream = await this.client.chat.completions.create({
      model: request.model,
      messages,
      stream: true,
      max_tokens: request.maxTokens ?? 8192,
      ...(tools?.length ? { tools } : {}),
      ...(request.toolChoice === 'required' ? { tool_choice: 'required' } :
        request.toolChoice && typeof request.toolChoice === 'object'
          ? { tool_choice: { type: 'function' as const, function: { name: request.toolChoice.name } } }
          : {}),
    }, { signal: request.abortSignal ?? undefined });

    const toolCalls = new Map<number, { id: string; name: string; args: string }>();
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      if (!choice) continue;
      const delta = choice.delta;

      if (delta.content) {
        yield { type: 'text_delta', text: delta.content };
      }

      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          if (!toolCalls.has(tc.index)) {
            toolCalls.set(tc.index, { id: tc.id ?? '', name: tc.function?.name ?? '', args: '' });
          }
          const buf = toolCalls.get(tc.index)!;
          if (tc.id) buf.id = tc.id;
          if (tc.function?.name) buf.name = tc.function.name;
          if (tc.function?.arguments) buf.args += tc.function.arguments;
        }
      }

      if (choice.finish_reason) {
        // Emit accumulated tool calls
        for (const [, tc] of toolCalls) {
          let input: Record<string, unknown> = {};
          try { input = JSON.parse(tc.args || '{}'); } catch { /* empty */ }
          yield { type: 'tool_use', id: tc.id, name: tc.name, input };
        }
        toolCalls.clear();
      }

      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? 0;
        outputTokens = chunk.usage.completion_tokens ?? 0;
      }
    }

    yield {
      type: 'message_complete',
      inputTokens,
      outputTokens,
      stopReason: 'end_turn',
    };
  }

  private toOpenAIMessages(systemPrompt: string, messages: Message[]): OpenAI.ChatCompletionMessageParam[] {
    const result: OpenAI.ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
    ];

    for (const msg of messages) {
      if (msg.role === 'system') continue;
      if (typeof msg.content === 'string') {
        result.push({ role: msg.role as 'user' | 'assistant', content: msg.content });
      } else {
        // Handle tool results as separate messages
        const toolResults = msg.content.filter(b => b.type === 'tool_result');
        const otherBlocks = msg.content.filter(b => b.type !== 'tool_result');

        if (otherBlocks.length > 0) {
          const text = otherBlocks.map(b => 'text' in b ? b.text : '').join('');
          if (text) result.push({ role: msg.role as 'user' | 'assistant', content: text });
        }

        for (const tr of toolResults) {
          if (tr.type === 'tool_result') {
            result.push({ role: 'tool', tool_call_id: tr.tool_use_id, content: tr.content });
          }
        }
      }
    }

    return result;
  }
}
