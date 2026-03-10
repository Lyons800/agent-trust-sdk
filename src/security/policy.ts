import type { PolicyRule, TenantContext } from '../types.js';

type PolicyEffect = 'allow' | 'deny' | 'require_approval';

interface PolicyResult {
  effect: PolicyEffect;
  matchedPolicy?: PolicyRule;
  reason?: string;
}

/**
 * ABAC policy engine for tool execution decisions.
 *
 * Evaluates policies in priority order. Deny wins within same priority.
 * Supports glob patterns for tools, time-of-day windows, domain conditions, and roles.
 */
export class PolicyEngine {
  private policies: PolicyRule[] = [];

  constructor(policies?: PolicyRule[]) {
    if (policies) this.policies = [...policies].sort((a, b) => b.priority - a.priority);
  }

  addPolicy(policy: PolicyRule): void {
    this.policies.push(policy);
    this.policies.sort((a, b) => b.priority - a.priority);
  }

  /** Evaluate all matching policies for a tool execution */
  evaluate(toolName: string, tenant?: TenantContext, context?: { targetDomain?: string }): PolicyResult {
    const now = new Date();
    let result: PolicyResult = { effect: 'allow' };

    for (const policy of this.policies) {
      if (!this.conditionsMatch(policy, toolName, tenant, context, now)) continue;

      // Deny always wins at same or higher priority
      if (policy.effect === 'deny') {
        return { effect: 'deny', matchedPolicy: policy, reason: policy.reason };
      }

      // First matching require_approval wins over allow
      if (policy.effect === 'require_approval' && result.effect === 'allow') {
        result = { effect: 'require_approval', matchedPolicy: policy, reason: policy.reason };
      }
    }

    return result;
  }

  private conditionsMatch(
    policy: PolicyRule,
    toolName: string,
    tenant?: TenantContext,
    context?: { targetDomain?: string },
    now?: Date
  ): boolean {
    const cond = policy.conditions;

    // Tool name match (glob)
    if (cond.tools?.length) {
      const matches = cond.tools.some(pattern => globMatch(pattern, toolName));
      if (!matches) return false;
    }

    // Time window check
    if (cond.timeWindow && now) {
      const [start, end] = cond.timeWindow.split('-').map(t => t.trim());
      if (start && end && !isInTimeWindow(now, start, end)) return false;
    }

    // Domain check (glob)
    if (cond.domains?.length && context?.targetDomain) {
      const matches = cond.domains.some(d => globMatch(d, context.targetDomain!));
      if (!matches) return false;
    }

    // Role check
    if (cond.roles?.length && tenant?.roles) {
      const hasRole = cond.roles.some(r => tenant.roles!.includes(r));
      if (!hasRole) return false;
    }

    return true;
  }
}

function globMatch(pattern: string, text: string): boolean {
  const regex = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'
  );
  return regex.test(text);
}

function isInTimeWindow(now: Date, start: string, end: string): boolean {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const startMinutes = (sh ?? 0) * 60 + (sm ?? 0);
  const endMinutes = (eh ?? 0) * 60 + (em ?? 0);
  return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
}
