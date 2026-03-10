/**
 * Built-in stop conditions for agent loop control.
 *
 * @example
 * ```typescript
 * const agent = new Agent({
 *   stopWhen: [stepCountIs(10), budgetExceeds(0.50)],
 * })
 * ```
 */

import type { StopCondition } from '../types.js';

/** Stop after N turns */
export function stepCountIs(maxTurns: number): StopCondition {
  return ({ turn }) => turn >= maxTurns;
}

/** Stop when total cost exceeds budget */
export function budgetExceeds(maxUsd: number): StopCondition {
  return ({ totalCostUsd }) => totalCostUsd >= maxUsd;
}

/** Stop when a specific tool is called */
export function toolCalled(toolName: string): StopCondition {
  return ({ lastToolCall }) => lastToolCall?.name === toolName;
}

/** Stop when total tokens exceed a limit */
export function tokenLimitReached(maxTokens: number): StopCondition {
  return ({ totalInputTokens, totalOutputTokens }) =>
    totalInputTokens + totalOutputTokens >= maxTokens;
}
