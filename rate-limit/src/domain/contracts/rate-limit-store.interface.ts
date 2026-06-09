export interface IRateLimitStore {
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
