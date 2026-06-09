import type { Redis } from 'ioredis';
import type { IRateLimitStore } from '../../../domain/contracts/rate-limit-store.interface';

export class RedisStore implements IRateLimitStore {
  constructor(private readonly redis: Redis) {}

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const count = await this.redis.incr(key);

    // TTL is set only when count reaches 1 (first write in this window).
    // This preserves the sliding-window boundary — a late EXPIRE would extend
    // the window on every request instead of anchoring it to the first hit.
    //
    // Known tradeoff: if the key expires in the gap between INCR and EXPIRE
    // (extremely unlikely in practice), the key will persist without a TTL
    // until it is next overwritten. A Lua script eliminates this race at the
    // cost of additional complexity; revisit if strict atomicity is required.
    if (count === 1) {
      await this.redis.expire(key, ttlSeconds);
    }

    return count;
  }

  async get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, 'EX', ttlSeconds);
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.redis.del(...(keys as [string, ...string[]]));
  }

  async setNX(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    // SET … NX EX is a single atomic command — no race between existence
    // check and TTL assignment, unlike a SETNX + EXPIRE pair.
    const result = await this.redis.set(key, value, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }
}
