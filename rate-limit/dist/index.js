'use strict';

// src/infrastructure/stores/redis/redis.store.ts
var RedisStore = class {
  constructor(redis) {
    this.redis = redis;
  }
  async increment(key, ttlSeconds) {
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, ttlSeconds);
    }
    return count;
  }
  async get(key) {
    return this.redis.get(key);
  }
  async set(key, value, ttlSeconds) {
    await this.redis.set(key, value, "EX", ttlSeconds);
  }
  async del(...keys) {
    if (keys.length === 0) return;
    await this.redis.del(...keys);
  }
  async setNX(key, value, ttlSeconds) {
    const result = await this.redis.set(key, value, "EX", ttlSeconds, "NX");
    return result === "OK";
  }
};

// src/infrastructure/stores/memory/in-memory.store.ts
var InMemoryStore = class {
  constructor() {
    this.entries = /* @__PURE__ */ new Map();
  }
  isAlive(entry) {
    return Date.now() < entry.expiresAt;
  }
  getLive(key) {
    const entry = this.entries.get(key);
    if (!entry) return void 0;
    if (!this.isAlive(entry)) {
      this.entries.delete(key);
      return void 0;
    }
    return entry;
  }
  async increment(key, ttlSeconds) {
    const entry = this.getLive(key);
    if (!entry) {
      this.entries.set(key, {
        value: "1",
        expiresAt: Date.now() + ttlSeconds * 1e3
      });
      return 1;
    }
    const next = parseInt(entry.value, 10) + 1;
    entry.value = String(next);
    return next;
  }
  async get(key) {
    return this.getLive(key)?.value ?? null;
  }
  async set(key, value, ttlSeconds) {
    this.entries.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1e3
    });
  }
  async del(...keys) {
    for (const key of keys) {
      this.entries.delete(key);
    }
  }
  async setNX(key, value, ttlSeconds) {
    if (this.getLive(key) !== void 0) return false;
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
  cleanup() {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.entries.delete(key);
      }
    }
  }
};

exports.InMemoryStore = InMemoryStore;
exports.RedisStore = RedisStore;
//# sourceMappingURL=index.js.map
//# sourceMappingURL=index.js.map