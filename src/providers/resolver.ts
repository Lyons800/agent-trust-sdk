import type { ModelProvider } from '../types.js';
import { AnthropicProvider } from './anthropic.js';
import { OpenAIProvider } from './openai.js';

const providerCache = new Map<string, ModelProvider>();

interface ResolvedModel {
  provider: ModelProvider;
  modelId: string;
}

/**
 * Resolve a model string like 'anthropic/claude-sonnet-4.5' to a provider + model ID.
 *
 * Supported formats:
 * - 'anthropic/claude-sonnet-4.5' → AnthropicProvider + 'claude-sonnet-4.5'
 * - 'openai/gpt-4.1' → OpenAIProvider + 'gpt-4.1'
 * - 'claude-sonnet-4.5' → defaults to Anthropic
 * - 'gpt-4.1' → defaults to OpenAI
 */
export function resolveModel(model: string): ResolvedModel {
  const parts = model.split('/');
  let providerKey: string;
  let modelId: string;

  if (parts.length >= 2) {
    providerKey = parts[0]!;
    modelId = parts.slice(1).join('/');
  } else {
    modelId = model;
    providerKey = inferProvider(model);
  }

  const provider = getOrCreateProvider(providerKey);
  return { provider, modelId };
}

function inferProvider(model: string): string {
  if (model.startsWith('claude') || model.startsWith('anthropic')) return 'anthropic';
  if (model.startsWith('gpt') || model.startsWith('o1') || model.startsWith('o3') || model.startsWith('o4')) return 'openai';
  // Default to anthropic
  return 'anthropic';
}

function getOrCreateProvider(key: string): ModelProvider {
  const cached = providerCache.get(key);
  if (cached) return cached;

  let provider: ModelProvider;
  switch (key) {
    case 'anthropic':
      provider = new AnthropicProvider();
      break;
    case 'openai':
      provider = new OpenAIProvider();
      break;
    default:
      throw new Error(
        `Unknown model provider: "${key}". Supported: anthropic, openai. ` +
        `Use registerProvider() to add custom providers.`
      );
  }

  providerCache.set(key, provider);
  return provider;
}

/** Register a custom model provider */
export function registerProvider(key: string, provider: ModelProvider): void {
  providerCache.set(key, provider);
}

/** Clear cached providers (useful for testing) */
export function clearProviders(): void {
  providerCache.clear();
}
