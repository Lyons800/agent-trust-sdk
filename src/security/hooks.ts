import type { SecurityConfig, TenantContext, PreToolUseResult, KnowledgeRule, RunContext } from '../types.js';
import { AutonomyManager } from './autonomy.js';
import { PolicyEngine } from './policy.js';
import { RiskScorer } from './risk.js';

interface SecurityDecision {
  action: 'allow' | 'deny' | 'require_approval' | 'shadow';
  reason?: string;
  layer: string;
  modifiedInput?: Record<string, unknown>;
}

/**
 * 5-layer security pipeline that runs before every tool execution.
 *
 * Layer 1: Autonomy level (shadow / approve_always / auto)
 * Layer 2: ABAC policy engine
 * Layer 3: Knowledge graph rules
 * Layer 4: Risk scoring
 * Layer 5: Tool-level needsApproval
 */
export class SecurityPipeline {
  private autonomy: AutonomyManager;
  private policy: PolicyEngine;
  private risk: RiskScorer;
  private knowledgeRules: KnowledgeRule[] = [];

  constructor(config?: SecurityConfig) {
    this.autonomy = new AutonomyManager({
      defaultLevel: config?.defaultAutonomy ?? 'auto',
      rules: config?.toolAutonomy,
    });
    this.policy = new PolicyEngine(config?.policies);
    this.risk = new RiskScorer();
  }

  /** Set knowledge graph rules for Layer 3 */
  setKnowledgeRules(rules: KnowledgeRule[]): void {
    this.knowledgeRules = rules;
  }

  /** Run the full security pipeline */
  async evaluate(
    toolName: string,
    input: Record<string, unknown>,
    context: RunContext,
    opts?: { needsApproval?: boolean | ((input: Record<string, unknown>, ctx: RunContext) => boolean | Promise<boolean>) }
  ): Promise<SecurityDecision> {
    // Layer 1: Autonomy level
    const autonomyLevel = this.autonomy.resolve(toolName, context.tenant);
    if (autonomyLevel === 'shadow') {
      return { action: 'shadow', layer: 'autonomy', reason: 'Tool is in shadow mode' };
    }
    if (autonomyLevel === 'approve_always') {
      return { action: 'require_approval', layer: 'autonomy', reason: 'Tool requires approval' };
    }

    // Layer 2: Policy engine
    const policyResult = this.policy.evaluate(toolName, context.tenant);
    if (policyResult.effect === 'deny') {
      return { action: 'deny', layer: 'policy', reason: policyResult.reason ?? `Denied by policy: ${policyResult.matchedPolicy?.name}` };
    }
    if (policyResult.effect === 'require_approval') {
      return { action: 'require_approval', layer: 'policy', reason: policyResult.reason ?? `Approval required by policy: ${policyResult.matchedPolicy?.name}` };
    }

    // Layer 3: Knowledge graph rules
    for (const rule of this.knowledgeRules) {
      if (this.ruleMatchesTool(rule, toolName, input)) {
        if (rule.action === 'block') {
          return { action: 'deny', layer: 'knowledge_rule', reason: `Blocked by learned rule: ${rule.rule}` };
        }
        if (rule.action === 'require_approval') {
          return { action: 'require_approval', layer: 'knowledge_rule', reason: `Approval required by rule: ${rule.rule}` };
        }
      }
    }

    // Layer 4: Risk scoring
    const riskScore = this.risk.score(toolName, input);
    if (riskScore.recommendation === 'deny') {
      return { action: 'deny', layer: 'risk', reason: `Risk score ${riskScore.score}/100 (${riskScore.level}): ${riskScore.factors.join(', ')}` };
    }
    if (riskScore.recommendation === 'require_approval') {
      return { action: 'require_approval', layer: 'risk', reason: `Risk score ${riskScore.score}/100 (${riskScore.level}): ${riskScore.factors.join(', ')}` };
    }

    // Layer 5: Tool-level needsApproval
    if (opts?.needsApproval) {
      const needs = typeof opts.needsApproval === 'function'
        ? await opts.needsApproval(input, context)
        : opts.needsApproval;
      if (needs) {
        return { action: 'require_approval', layer: 'tool_config', reason: 'Tool requires explicit approval' };
      }
    }

    return { action: 'allow', layer: 'none' };
  }

  /** Convert a security decision to a PreToolUseResult */
  toHookResult(decision: SecurityDecision): PreToolUseResult {
    switch (decision.action) {
      case 'allow': return { action: 'allow' };
      case 'deny': return { action: 'deny', reason: decision.reason ?? 'Denied by security pipeline' };
      case 'require_approval': return { action: 'require_approval', reason: decision.reason };
      case 'shadow': return { action: 'deny', reason: decision.reason ?? 'Tool is in shadow mode' };
    }
  }

  private ruleMatchesTool(rule: KnowledgeRule, toolName: string, input: Record<string, unknown>): boolean {
    const ruleText = rule.rule.toLowerCase();
    const toolLower = toolName.toLowerCase();
    const inputStr = JSON.stringify(input).toLowerCase();

    // Simple keyword matching — check if the rule text mentions the tool or input content
    return ruleText.includes(toolLower) || toolLower.split('_').some(word => ruleText.includes(word)) ||
      Object.values(input).some(v => typeof v === 'string' && ruleText.includes(v.toLowerCase()));
  }
}
