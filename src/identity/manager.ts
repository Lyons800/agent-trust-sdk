import type { IdentityConfig } from '../types.js';

interface IdentityVersion {
  version: number;
  config: IdentityConfig;
  createdAt: Date;
  createdBy?: string;
}

interface IdentityOverride {
  userId: string;
  overrides: Partial<IdentityConfig>;
}

/**
 * Manages agent identity with versioning, per-user overrides, and rollback.
 *
 * Features:
 * - Version history for all identity changes
 * - Per-user overrides (e.g., different greeting style per user)
 * - Rollback to any previous version
 * - System prompt generation from identity config
 */
export class IdentityManager {
  private versions: IdentityVersion[] = [];
  private overrides = new Map<string, IdentityOverride>();
  private currentVersion = 0;

  constructor(initial?: IdentityConfig) {
    if (initial) {
      this.versions.push({ version: 1, config: initial, createdAt: new Date() });
      this.currentVersion = 1;
    }
  }

  /** Get current identity, optionally with user overrides applied */
  getIdentity(userId?: string): IdentityConfig {
    const base = this.versions[this.currentVersion - 1]?.config ?? {};
    if (!userId) return base;

    const override = this.overrides.get(userId);
    if (!override) return base;

    return { ...base, ...override.overrides };
  }

  /** Update identity (creates new version) */
  update(config: Partial<IdentityConfig>, updatedBy?: string): IdentityVersion {
    const current = this.getIdentity();
    const merged = { ...current, ...config };
    const version: IdentityVersion = {
      version: this.versions.length + 1,
      config: merged,
      createdAt: new Date(),
      createdBy: updatedBy,
    };
    this.versions.push(version);
    this.currentVersion = version.version;
    return version;
  }

  /** Set per-user identity overrides */
  setOverride(userId: string, overrides: Partial<IdentityConfig>): void {
    this.overrides.set(userId, { userId, overrides });
  }

  /** Remove per-user overrides */
  removeOverride(userId: string): void {
    this.overrides.delete(userId);
  }

  /** Rollback to a specific version */
  rollback(version: number): IdentityConfig {
    if (version < 1 || version > this.versions.length) {
      throw new Error(`Version ${version} does not exist. Range: 1-${this.versions.length}`);
    }
    this.currentVersion = version;
    return this.versions[version - 1]!.config;
  }

  /** Get version history */
  getHistory(): IdentityVersion[] {
    return [...this.versions];
  }

  /** Generate system prompt section from identity config */
  toSystemPrompt(userId?: string): string {
    const identity = this.getIdentity(userId);
    const parts: string[] = [];

    if (identity.displayName) {
      parts.push(`Your name is ${identity.displayName}.`);
    }
    if (identity.personality) {
      parts.push(identity.personality);
    }
    if (identity.communicationStyle) {
      const styles = Object.entries(identity.communicationStyle)
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ');
      parts.push(`Communication style: ${styles}`);
    }
    if (identity.restrictions?.length) {
      parts.push(`You must NOT: ${identity.restrictions.join('; ')}`);
    }
    if (identity.domainKnowledge) {
      parts.push(identity.domainKnowledge);
    }
    if (identity.greetingStyle) {
      parts.push(`When greeting users: ${identity.greetingStyle}`);
    }

    return parts.join('\n');
  }
}
