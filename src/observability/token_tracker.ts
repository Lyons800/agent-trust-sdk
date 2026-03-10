import type { EventSink } from '../types.js';

interface TokenBudget {
  maxTokens: number;
  warningThreshold: number; // 0-1
}

interface UsageRecord {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  lastUpdated: Date;
}

/**
 * Per-org token budget tracker.
 * Tracks cumulative usage and enforces budget limits.
 */
export class TokenTracker {
  private budgets = new Map<string, TokenBudget>();
  private usage = new Map<string, UsageRecord>();
  private sink?: EventSink;

  constructor(opts?: { eventSink?: EventSink }) {
    this.sink = opts?.eventSink;
  }

  /** Set budget for an org */
  setBudget(orgId: string, maxTokens: number, warningThreshold = 0.8): void {
    this.budgets.set(orgId, { maxTokens, warningThreshold });
  }

  /** Record token usage */
  record(orgId: string, inputTokens: number, outputTokens: number, costUsd: number): void {
    const existing = this.usage.get(orgId) ?? {
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      lastUpdated: new Date(),
    };

    existing.inputTokens += inputTokens;
    existing.outputTokens += outputTokens;
    existing.costUsd += costUsd;
    existing.lastUpdated = new Date();
    this.usage.set(orgId, existing);

    // Check budget
    const budget = this.budgets.get(orgId);
    if (budget) {
      const totalTokens = existing.inputTokens + existing.outputTokens;
      const ratio = totalTokens / budget.maxTokens;

      if (ratio >= 1) {
        this.emitBudgetEvent(orgId, 'budget_exceeded', totalTokens, budget.maxTokens);
      } else if (ratio >= budget.warningThreshold) {
        this.emitBudgetEvent(orgId, 'budget_warning', totalTokens, budget.maxTokens);
      }
    }
  }

  /** Check if org has remaining budget */
  hasRemainingBudget(orgId: string): boolean {
    const budget = this.budgets.get(orgId);
    if (!budget) return true; // No budget = unlimited
    const record = this.usage.get(orgId);
    if (!record) return true;
    return (record.inputTokens + record.outputTokens) < budget.maxTokens;
  }

  /** Get current usage for an org */
  getUsage(orgId: string): UsageRecord | null {
    return this.usage.get(orgId) ?? null;
  }

  /** Reset usage for an org (e.g., monthly reset) */
  resetUsage(orgId: string): void {
    this.usage.delete(orgId);
  }

  private emitBudgetEvent(orgId: string, type: string, currentTokens: number, maxTokens: number): void {
    this.sink?.emit({
      type,
      timestamp: new Date(),
      traceId: '',
      sessionId: '',
      agentId: '',
      orgId,
      data: { currentTokens, maxTokens, ratio: currentTokens / maxTokens },
    });
  }
}
