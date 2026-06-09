import type { IRateLimitStore } from '../../../domain/contracts/rate-limit-store.interface';

interface StoreEntry {
  value: string;
  expiresAt: number;
}

export class InMemoryStore implements IRateLimitStore {
  private readonly entries = new Map<string, StoreEntry>();

  private isAlive(entry: StoreEntry): boolean {
    return Date.now() < entry.expiresAt;
  }

  private getLive(key: string): StoreEntry | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (!this.isAlive(entry)) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const entry = this.getLive(key);

    if (!entry) {
      this.entries.set(key, {
        value: '1',
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
      return 1;
    }

    // Do not update expiresAt — mirrors Redis INCR which never resets TTL.
    const next = parseInt(entry.value, 10) + 1;
    entry.value = String(next);
    return next;
  }

  async get(key: string): Promise<string | null> {
    return this.getLive(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.entries.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.entries.delete(key);
    }
  }

  async setNX(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (this.getLive(key) !== undefined) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }

  /**
   * Evicts all expired entries in a single pass.
   *
   * Lazy eviction (on individual key access) is sufficient for correctness,
   * but long-running processes accumulate stale entries that lazy eviction
   * alone will never visit. Call this periodically — e.g. on a setInterval —
   * to bound memory growth when key churn is high.
   */
  cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.entries.delete(key);
      }
    }
  }
}
