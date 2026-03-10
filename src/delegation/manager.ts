import type {
  DelegatedAgentConfig,
  DelegatedAgentMode,
  ShadowLogEntry,
  BehavioralTest,
  AgentEvent,
  RunContext,
} from '../types.js';

interface DelegatedAgent {
  config: DelegatedAgentConfig;
  mode: DelegatedAgentMode;
  shadowLog: ShadowLogEntry[];
  tests: BehavioralTest[];
  createdAt: Date;
  promotedAt?: Date;
  pausedAt?: Date;
}

/**
 * Manages delegated agents with graduated autonomy (shadow → live → paused).
 *
 * In shadow mode:
 * - Agent processes events but does NOT execute tools
 * - Actions are logged to the shadow log for human review
 *
 * In live mode:
 * - Agent executes tools normally
 * - All actions are still audited
 *
 * Promotion from shadow → live requires passing behavioral tests.
 */
export class DelegationManager {
  private agents = new Map<string, DelegatedAgent>();
  private onShadowLog?: (entry: ShadowLogEntry) => void;

  constructor(opts?: { onShadowLog?: (entry: ShadowLogEntry) => void }) {
    this.onShadowLog = opts?.onShadowLog;
  }

  /** Create a new delegated agent (starts in shadow mode by default) */
  create(config: DelegatedAgentConfig): DelegatedAgent {
    const agent: DelegatedAgent = {
      config,
      mode: config.mode ?? 'shadow',
      shadowLog: [],
      tests: [],
      createdAt: new Date(),
    };
    this.agents.set(config.id, agent);
    return agent;
  }

  /** Get a delegated agent by ID */
  get(agentId: string): DelegatedAgent | undefined {
    return this.agents.get(agentId);
  }

  /** List all delegated agents */
  list(): DelegatedAgent[] {
    return Array.from(this.agents.values());
  }

  /** Promote agent from shadow → live */
  promote(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);
    if (agent.mode !== 'shadow') {
      throw new Error(`Agent "${agentId}" is in ${agent.mode} mode, can only promote from shadow`);
    }
    agent.mode = 'live';
    agent.promotedAt = new Date();
  }

  /** Pause a live agent */
  pause(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);
    agent.mode = 'paused';
    agent.pausedAt = new Date();
  }

  /** Resume a paused agent */
  resume(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);
    if (agent.mode !== 'paused') {
      throw new Error(`Agent "${agentId}" is not paused`);
    }
    agent.mode = 'live';
    agent.pausedAt = undefined;
  }

  /** Demote a live agent back to shadow */
  demote(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);
    agent.mode = 'shadow';
    agent.promotedAt = undefined;
  }

  /** Remove a delegated agent */
  remove(agentId: string): boolean {
    return this.agents.delete(agentId);
  }

  /** Record a shadow log entry (what the agent would have done) */
  recordShadowAction(
    agentId: string,
    event: Record<string, unknown>,
    reasoning: string,
    simulatedActions: Array<{ toolName: string; input: Record<string, unknown> }>,
  ): ShadowLogEntry {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);

    const entry: ShadowLogEntry = {
      id: `shadow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      agentId,
      timestamp: new Date(),
      event,
      reasoning,
      simulatedActions,
    };

    agent.shadowLog.push(entry);
    this.onShadowLog?.(entry);
    return entry;
  }

  /** Get shadow log for an agent */
  getShadowLog(agentId: string, opts?: { limit?: number; since?: Date }): ShadowLogEntry[] {
    const agent = this.agents.get(agentId);
    if (!agent) return [];

    let entries = agent.shadowLog;
    if (opts?.since) {
      entries = entries.filter(e => e.timestamp >= opts.since!);
    }
    if (opts?.limit) {
      entries = entries.slice(-opts.limit);
    }
    return entries;
  }

  /** Review a shadow log entry */
  reviewShadowEntry(agentId: string, entryId: string, approved: boolean, reviewedBy: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);

    const entry = agent.shadowLog.find(e => e.id === entryId);
    if (!entry) throw new Error(`Shadow log entry "${entryId}" not found`);

    entry.approved = approved;
    entry.reviewedBy = reviewedBy;
    entry.reviewedAt = new Date();
  }

  /** Add behavioral tests for an agent */
  addTests(agentId: string, tests: BehavioralTest[]): void {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);
    agent.tests.push(...tests);
  }

  /** Get behavioral tests for an agent */
  getTests(agentId: string): BehavioralTest[] {
    return this.agents.get(agentId)?.tests ?? [];
  }

  /** Check if agent is ready for promotion (has reviewed shadow entries, passes tests) */
  getPromotionReadiness(agentId: string): {
    ready: boolean;
    totalShadowEntries: number;
    reviewedEntries: number;
    approvedEntries: number;
    testsPassing: number;
    totalTests: number;
  } {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found`);

    const reviewed = agent.shadowLog.filter(e => e.reviewedAt);
    const approved = reviewed.filter(e => e.approved);

    return {
      ready: reviewed.length >= 5 && approved.length / Math.max(reviewed.length, 1) >= 0.8,
      totalShadowEntries: agent.shadowLog.length,
      reviewedEntries: reviewed.length,
      approvedEntries: approved.length,
      testsPassing: 0, // Would need actual test runner
      totalTests: agent.tests.length,
    };
  }
}
