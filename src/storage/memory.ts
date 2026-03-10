import type { StorageBackend, Checkpoint } from '../types.js';

/**
 * In-memory storage backend for development and testing.
 * Data is lost on process restart.
 */
export class InMemoryStorageBackend implements StorageBackend {
  private store = new Map<string, { value: unknown; expiresAt?: number }>();
  private checkpoints = new Map<string, Checkpoint>();

  async get(key: string): Promise<unknown | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: unknown, ttl?: number): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: ttl ? Date.now() + ttl * 1000 : undefined,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async saveCheckpoint(sessionId: string, checkpoint: Checkpoint): Promise<void> {
    this.checkpoints.set(sessionId, checkpoint);
  }

  async loadCheckpoint(sessionId: string): Promise<Checkpoint | null> {
    return this.checkpoints.get(sessionId) ?? null;
  }

  /** Clear all data (useful for testing) */
  clear(): void {
    this.store.clear();
    this.checkpoints.clear();
  }
}
