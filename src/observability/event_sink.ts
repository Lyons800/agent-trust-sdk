import type { EventSink, ObservabilityEvent } from '../types.js';

/**
 * Buffered event sink that batches events and flushes periodically.
 * Override `writeBatch()` for custom persistence (DB, file, external service).
 */
export class BufferedEventSink implements EventSink {
  private buffer: ObservabilityEvent[] = [];
  private flushInterval: ReturnType<typeof setInterval> | null = null;
  private maxBufferSize: number;
  private flushIntervalMs: number;
  private writer: (events: ObservabilityEvent[]) => Promise<void>;

  constructor(opts?: {
    maxBufferSize?: number;
    flushIntervalMs?: number;
    writer?: (events: ObservabilityEvent[]) => Promise<void>;
  }) {
    this.maxBufferSize = opts?.maxBufferSize ?? 100;
    this.flushIntervalMs = opts?.flushIntervalMs ?? 5000;
    this.writer = opts?.writer ?? (async (events) => {
      for (const e of events) {
        console.log(JSON.stringify({ ...e, timestamp: e.timestamp.toISOString() }));
      }
    });
  }

  /** Start periodic flushing */
  start(): void {
    if (this.flushInterval) return;
    this.flushInterval = setInterval(() => void this.flush(), this.flushIntervalMs);
  }

  /** Stop periodic flushing and flush remaining events */
  async stop(): Promise<void> {
    if (this.flushInterval) {
      clearInterval(this.flushInterval);
      this.flushInterval = null;
    }
    await this.flush();
  }

  emit(event: ObservabilityEvent): void {
    this.buffer.push(event);
    if (this.buffer.length >= this.maxBufferSize) {
      void this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;
    const batch = this.buffer.splice(0);
    try {
      await this.writer(batch);
    } catch (err) {
      // Re-add failed events to front of buffer
      this.buffer.unshift(...batch);
      console.error('Failed to flush events:', err);
    }
  }
}

/**
 * Simple console event sink for development.
 */
export class ConsoleEventSink implements EventSink {
  emit(event: ObservabilityEvent): void {
    console.log(`[${event.type}] ${event.agentId}`, JSON.stringify(event.data));
  }
}
