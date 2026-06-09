import { Redis } from 'ioredis';

interface IRateLimitStore {
    /**
     * Atomically increments the counter at `key`. Sets the TTL only on the
     * very first increment (count === 1) so the window is never extended by
     * subsequent requests.
     */
    increment(key: string, ttlSeconds: number): Promise<number>;
    /** Returns the raw string value at `key`, or null if missing / expired. */
    get(key: string): Promise<string | null>;
    /** Unconditionally writes `value` at `key` with a fresh TTL. */
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
    /** Removes one or more keys. Non-existent keys are silently ignored. */
    del(...keys: string[]): Promise<void>;
    /**
     * Sets `key` to `value` with `ttlSeconds` only when the key does not
     * already exist (SET … NX semantics). Returns true if the key was written,
     * false if it already existed.
     */
    setNX(key: string, value: string, ttlSeconds: number): Promise<boolean>;
}

declare class RedisStore implements IRateLimitStore {
    private readonly redis;
    constructor(redis: Redis);
    increment(key: string, ttlSeconds: number): Promise<number>;
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
    del(...keys: string[]): Promise<void>;
    setNX(key: string, value: string, ttlSeconds: number): Promise<boolean>;
}

declare class InMemoryStore implements IRateLimitStore {
    private readonly entries;
    private isAlive;
    private getLive;
    increment(key: string, ttlSeconds: number): Promise<number>;
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
    del(...keys: string[]): Promise<void>;
    setNX(key: string, value: string, ttlSeconds: number): Promise<boolean>;
    /**
     * Evicts all expired entries in a single pass.
     *
     * Lazy eviction (on individual key access) is sufficient for correctness,
     * but long-running processes accumulate stale entries that lazy eviction
     * alone will never visit. Call this periodically — e.g. on a setInterval —
     * to bound memory growth when key churn is high.
     */
    cleanup(): void;
}

export { type IRateLimitStore, InMemoryStore, RedisStore };
