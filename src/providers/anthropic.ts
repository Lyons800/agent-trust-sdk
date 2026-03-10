import Anthropic from '@anthropic-ai/sdk';
import type { ModelProvider, ModelRequest, ModelEvent, Message, ContentBlock, ToolDefinition } from '../types.js';

export class AnthropicProvider implements ModelProvider {
  id = 'anthropic';
  private client: Anthropic;

  constructor(opts?: { apiKey?: string }) {
    this.client = new Anthropic({ apiKey: opts?.apiKey });
  }

  async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
    const messages = this.toAnthropicMessages(request.messages);
    const tools = request.tools?.map(t => this.toAnthropicTool(t));

    const params: Anthropic.MessageCreateParams = {
      model: request.model,
      max_tokens: request.maxTokens ?? 8192,
      system: request.systemPrompt,
      messages,
      stream: true,
      ...(tools?.length ? { tools } : {}),
      ...(request.toolChoice === 'required'
        ? { tool_choice: { type: 'any' as const } }
        : request.toolChoice && typeof request.toolChoice === 'object'
          ? { tool_choice: { type: 'tool' as const, name: request.toolChoice.name } }
          : {}),
    };

    if (request.thinking) {
      const budget = typeof request.thinking === 'object' ? request.thinking.budgetTokens : 10000;
      (params as unknown as Record<string, unknown>).thinking = { type: 'enabled', budget_tokens: budget };
    }

    const stream = this.client.messages.stream(params, {
      signal: request.abortSignal ?? undefined,
    });

    const toolInputBuffers = new Map<number, { id: string; name: string; json: string }>();

    for await (const event of stream) {
      if (event.type === 'content_block_start') {
        const block = event.content_block;
        if (block.type === 'thinking') {
          // Will get deltas
        } else if (block.type === 'tool_use') {
          toolInputBuffers.set(event.index, { id: block.id, name: block.name, json: '' });
        }
      } else if (event.type === 'content_block_delta') {
        const delta = event.delta;
        if (delta.type === 'text_delta') {
          yield { type: 'text_delta', text: delta.text };
        } else if (delta.type === 'thinking_delta') {
          yield { type: 'thinking_delta', thinking: delta.thinking };
        } else if (delta.type === 'input_json_delta') {
          const buf = toolInputBuffers.get(event.index);
          if (buf) buf.json += delta.partial_json;
        }
      } else if (event.type === 'content_block_stop') {
        const buf = toolInputBuffers.get(event.index);
        if (buf) {
          let input: Record<string, unknown> = {};
          try { input = JSON.parse(buf.json || '{}'); } catch { /* empty */ }
          yield { type: 'tool_use', id: buf.id, name: buf.name, input };
          toolInputBuffers.delete(event.index);
        }
      } else if (event.type === 'message_delta') {
        // Final message stats
      }
    }

    const finalMessage = await stream.finalMessage();
    yield {
      type: 'message_complete',
      inputTokens: finalMessage.usage.input_tokens,
      outputTokens: finalMessage.usage.output_tokens,
      stopReason: finalMessage.stop_reason ?? 'end_turn',
    };
  }

  private toAnthropicMessages(messages: Message[]): Anthropic.MessageParam[] {
    return messages.filter(m => m.role !== 'system').map(msg => ({
      role: msg.role as 'user' | 'assistant',
      content: typeof msg.content === 'string'
        ? msg.content
        : (msg.content as ContentBlock[]).map(b => this.toAnthropicBlock(b)).filter(Boolean) as Anthropic.ContentBlockParam[],
    }));
  }

  private toAnthropicBlock(block: ContentBlock): Anthropic.ContentBlockParam | null {
    switch (block.type) {
      case 'text': return { type: 'text', text: block.text };
      case 'tool_use': return { type: 'tool_use', id: block.id, name: block.name, input: block.input };
      case 'tool_result': return { type: 'tool_result', tool_use_id: block.tool_use_id, content: block.content, is_error: block.is_error };
      case 'image': return block.source.type === 'base64'
        ? { type: 'image', source: { type: 'base64', media_type: block.source.media_type as Anthropic.Base64ImageSource['media_type'], data: block.source.data } }
        : null;
      default: return null;
    }
  }

  private toAnthropicTool(tool: ToolDefinition): Anthropic.Tool {
    return {
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Tool['input_schema'],
    };
  }
}
