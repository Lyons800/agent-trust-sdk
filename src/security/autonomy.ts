import type { AutonomyLevel, TenantContext } from '../types.js';

interface AutonomyRule {
  pattern: string;
  level: AutonomyLevel;
  userId?: string;
}

/**
 * Resolves autonomy levels for tools using glob pattern matching.
 *
 * Resolution order:
 * 1. User-specific exact match
 * 2. User-specific glob match
 * 3. Org-wide exact match
 * 4. Org-wide glob match
 * 5. Default level
 */
export class AutonomyManager {
  private rules: AutonomyRule[] = [];
  private defaultLevel: AutonomyLevel = 'auto';

  constructor(config?: { defaultLevel?: AutonomyLevel; rules?: Record<string, AutonomyLevel> }) {
    if (config?.defaultLevel) this.defaultLevel = config.defaultLevel;
    if (config?.rules) {
      for (const [pattern, level] of Object.entries(config.rules)) {
        this.rules.push({ pattern, level });
      }
    }
  }

  /** Add a rule */
  addRule(pattern: string, level: AutonomyLevel, userId?: string): void {
    this.rules.push({ pattern, level, userId });
  }

  /** Resolve the autonomy level for a tool */
  resolve(toolName: string, tenant?: TenantContext): AutonomyLevel {
    const userId = tenant?.userId;

    // 1. User-specific exact match
    if (userId) {
      const userExact = this.rules.find(r => r.userId === userId && r.pattern === toolName);
      if (userExact) return userExact.level;
    }

    // 2. User-specific glob match
    if (userId) {
      const userGlob = this.rules.find(r => r.userId === userId && r.pattern !== toolName && globMatch(r.pattern, toolName));
      if (userGlob) return userGlob.level;
    }

    // 3. Org-wide exact match
    const orgExact = this.rules.find(r => !r.userId && r.pattern === toolName);
    if (orgExact) return orgExact.level;

    // 4. Org-wide glob match
    const orgGlob = this.rules.find(r => !r.userId && r.pattern !== toolName && globMatch(r.pattern, toolName));
    if (orgGlob) return orgGlob.level;

    return this.defaultLevel;
  }
}

/** Simple glob matching (supports * and ?) */
function globMatch(pattern: string, text: string): boolean {
  const regex = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'
  );
  return regex.test(text);
}
