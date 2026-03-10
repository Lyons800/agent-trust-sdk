import type { RiskScore } from '../types.js';

const DESTRUCTIVE_PATTERNS = ['delete', 'remove', 'drop', 'destroy', 'purge', 'wipe', 'kill', 'terminate'];
const EXTERNAL_PATTERNS = ['send', 'post', 'publish', 'deploy', 'push', 'upload', 'share', 'forward'];
const SENSITIVE_PATTERNS = ['password', 'secret', 'token', 'key', 'credential', 'auth', 'ssn', 'credit_card'];
const ADMIN_PATTERNS = ['admin', 'sudo', 'root', 'escalate', 'privilege', 'permission', 'grant', 'revoke'];

/**
 * Heuristic risk scorer for tool executions.
 * Analyzes tool names and input patterns to estimate risk level.
 */
export class RiskScorer {
  /** Score a tool execution */
  score(toolName: string, input: Record<string, unknown>): RiskScore {
    let totalScore = 0;
    const factors: string[] = [];
    const nameLower = toolName.toLowerCase();
    const inputStr = JSON.stringify(input).toLowerCase();

    // Destructive tool patterns
    if (DESTRUCTIVE_PATTERNS.some(p => nameLower.includes(p))) {
      totalScore += 30;
      factors.push('destructive_tool_name');
    }

    // External/outbound actions
    if (EXTERNAL_PATTERNS.some(p => nameLower.includes(p))) {
      totalScore += 20;
      factors.push('external_action');
    }

    // Sensitive data in input
    if (SENSITIVE_PATTERNS.some(p => inputStr.includes(p))) {
      totalScore += 25;
      factors.push('sensitive_data_in_input');
    }

    // Admin/privilege operations
    if (ADMIN_PATTERNS.some(p => nameLower.includes(p) || inputStr.includes(p))) {
      totalScore += 25;
      factors.push('admin_operation');
    }

    // Large input (might be injecting data)
    if (inputStr.length > 5000) {
      totalScore += 10;
      factors.push('large_input');
    }

    // Multiple targets (batch operations)
    const arrayValues = Object.values(input).filter(Array.isArray);
    if (arrayValues.some(a => a.length > 10)) {
      totalScore += 15;
      factors.push('batch_operation');
    }

    // URL targets (external)
    if (/https?:\/\//.test(inputStr)) {
      totalScore += 10;
      factors.push('url_in_input');
    }

    const score = Math.min(totalScore, 100);
    const level = score >= 70 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
    const recommendation = score >= 70 ? 'deny' : score >= 40 ? 'require_approval' : 'allow';

    return { score, level, factors, recommendation };
  }
}
