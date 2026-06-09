# Project Context — @wazobiatech/rate-limit v0.1.0

> Production-grade rate limiting store interface for NestJS, Express, and Node.js

_Generated: 2026-06-09T14:51:33.784Z_

---
## Directory Structure

```
@wazobiatech/rate-limit/
|-- src/
|   |-- domain/
|   |   +-- contracts/
|   |       +-- rate-limit-store.interface.ts
|   |-- infrastructure/
|   |   +-- stores/
|   |       |-- memory/
|   |       |   +-- in-memory.store.ts
|   |       +-- redis/
|   |           +-- redis.store.ts
|   +-- index.ts
|-- tests/
|   |-- in-memory.store.spec.ts
|   +-- redis.store.spec.ts
|-- jest.config.js
|-- package.json
|-- tsconfig.json
|-- tsconfig.test.json
+-- tsup.config.ts
```

---
## File Contents

### `src/domain/contracts/rate-limit-store.interface.ts`

```typescript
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

```

---

### `src/infrastructure/stores/memory/in-memory.store.ts`

```typescript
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

```

---

### `src/infrastructure/stores/redis/redis.store.ts`

```typescript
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

```

---

### `src/index.ts`

```typescript
export type { IRateLimitStore } from './domain/contracts/rate-limit-store.interface';
export { RedisStore } from './infrastructure/stores/redis/redis.store';
export { InMemoryStore } from './infrastructure/stores/memory/in-memory.store';

```

---

### `tests/in-memory.store.spec.ts`

```typescript
import type { IRateLimitStore } from '../src/domain/contracts/rate-limit-store.interface';
import { InMemoryStore } from '../src/infrastructure/stores/memory/in-memory.store';

describe('InMemoryStore', () => {
  let store: InMemoryStore;

  beforeEach(() => {
    jest.useFakeTimers();
    store = new InMemoryStore();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('satisfies the IRateLimitStore interface', () => {
    const typed: IRateLimitStore = store;
    expect(typed).toBeDefined();
  });

  // ---------------------------------------------------------------------------
  // increment
  // ---------------------------------------------------------------------------

  describe('increment', () => {
    it('initialises a new key to 1 and applies the TTL', async () => {
      const count = await store.increment('rl:user:1', 60);

      expect(count).toBe(1);
      expect(await store.get('rl:user:1')).toBe('1');
    });

    it('increments an existing key without resetting its TTL', async () => {
      await store.increment('rl:user:1', 60);

      jest.advanceTimersByTime(30_000); // 30 s into the 60 s window

      const count = await store.increment('rl:user:1', 60);
      expect(count).toBe(2);

      // The window anchored at t=0 expires at t=60 s.
      jest.advanceTimersByTime(30_001); // now at 60 001 ms — past expiry
      expect(await store.get('rl:user:1')).toBeNull();
    });

    it('returns sequential counts for multiple increments', async () => {
      for (let i = 1; i <= 5; i++) {
        expect(await store.increment('rl:user:1', 60)).toBe(i);
      }
    });

    it('resets to 1 with a fresh TTL when the key has expired', async () => {
      await store.increment('rl:user:1', 1);

      jest.advanceTimersByTime(1_001); // past the 1 s TTL

      const count = await store.increment('rl:user:1', 60);
      expect(count).toBe(1);
    });

    it('treats independent keys as isolated counters', async () => {
      expect(await store.increment('rl:a', 60)).toBe(1);
      expect(await store.increment('rl:b', 60)).toBe(1);
      expect(await store.increment('rl:a', 60)).toBe(2);
    });
  });

  // ---------------------------------------------------------------------------
  // get
  // ---------------------------------------------------------------------------

  describe('get', () => {
    it('returns null for a key that was never set', async () => {
      expect(await store.get('no-such-key')).toBeNull();
    });

    it('returns the current value for an existing key', async () => {
      await store.set('key:1', 'hello', 60);

      expect(await store.get('key:1')).toBe('hello');
    });

    it('returns null after the TTL has elapsed', async () => {
      await store.set('key:1', 'hello', 1);

      jest.advanceTimersByTime(1_001);

      expect(await store.get('key:1')).toBeNull();
    });

    it('returns the value up to but not including the expiry boundary', async () => {
      await store.set('key:1', 'alive', 2);

      jest.advanceTimersByTime(1_999);
      expect(await store.get('key:1')).toBe('alive');

      jest.advanceTimersByTime(2);
      expect(await store.get('key:1')).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // set
  // ---------------------------------------------------------------------------

  describe('set', () => {
    it('stores a value that can be retrieved immediately', async () => {
      await store.set('key:1', 'value', 30);

      expect(await store.get('key:1')).toBe('value');
    });

    it('overwrites an existing key with a new value and TTL', async () => {
      await store.set('key:1', 'old', 60);
      await store.set('key:1', 'new', 10);

      expect(await store.get('key:1')).toBe('new');

      jest.advanceTimersByTime(10_001);
      expect(await store.get('key:1')).toBeNull();
    });

    it('accepts numeric strings', async () => {
      await store.set('key:1', '42', 60);

      expect(await store.get('key:1')).toBe('42');
    });
  });

  // ---------------------------------------------------------------------------
  // del
  // ---------------------------------------------------------------------------

  describe('del', () => {
    it('removes a single key', async () => {
      await store.set('key:1', 'value', 60);
      await store.del('key:1');

      expect(await store.get('key:1')).toBeNull();
    });

    it('removes multiple keys in one call', async () => {
      await store.set('key:1', 'v1', 60);
      await store.set('key:2', 'v2', 60);
      await store.del('key:1', 'key:2');

      expect(await store.get('key:1')).toBeNull();
      expect(await store.get('key:2')).toBeNull();
    });

    it('does not affect keys that were not targeted', async () => {
      await store.set('key:1', 'keep', 60);
      await store.set('key:2', 'gone', 60);
      await store.del('key:2');

      expect(await store.get('key:1')).toBe('keep');
    });

    it('is a no-op for a key that does not exist', async () => {
      await expect(store.del('ghost')).resolves.toBeUndefined();
    });

    it('handles zero arguments without error', async () => {
      await expect(store.del()).resolves.toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // setNX
  // ---------------------------------------------------------------------------

  describe('setNX', () => {
    it('writes the key and returns true when the key does not exist', async () => {
      const result = await store.setNX('key:1', 'value', 60);

      expect(result).toBe(true);
      expect(await store.get('key:1')).toBe('value');
    });

    it('returns false and leaves the value unchanged when the key exists', async () => {
      await store.set('key:1', 'original', 60);

      const result = await store.setNX('key:1', 'overwrite', 60);

      expect(result).toBe(false);
      expect(await store.get('key:1')).toBe('original');
    });

    it('writes the key and returns true when the previous entry has expired', async () => {
      await store.set('key:1', 'old', 1);

      jest.advanceTimersByTime(1_001);

      const result = await store.setNX('key:1', 'new', 60);

      expect(result).toBe(true);
      expect(await store.get('key:1')).toBe('new');
    });
  });

  // ---------------------------------------------------------------------------
  // cleanup
  // ---------------------------------------------------------------------------

  describe('cleanup', () => {
    it('evicts expired entries and preserves live ones', async () => {
      await store.set('expire-soon', 'x', 1);
      await store.set('keep', 'y', 60);

      jest.advanceTimersByTime(1_001);

      store.cleanup();

      expect(await store.get('expire-soon')).toBeNull();
      expect(await store.get('keep')).toBe('y');
    });

    it('is safe to call on an empty store', () => {
      expect(() => store.cleanup()).not.toThrow();
    });

    it('is safe to call when no entries have expired yet', async () => {
      await store.set('key:1', 'v', 60);

      store.cleanup();

      expect(await store.get('key:1')).toBe('v');
    });
  });
});

```

---

### `tests/redis.store.spec.ts`

```typescript
import type { Redis } from 'ioredis';
import type { IRateLimitStore } from '../src/domain/contracts/rate-limit-store.interface';
import { RedisStore } from '../src/infrastructure/stores/redis/redis.store';

type RedisSubset = Pick<Redis, 'incr' | 'expire' | 'get' | 'set' | 'del'>;

function makeMockRedis(): jest.Mocked<RedisSubset> {
  return {
    incr: jest.fn(),
    expire: jest.fn(),
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  };
}

describe('RedisStore', () => {
  let store: IRateLimitStore;
  let redis: jest.Mocked<RedisSubset>;

  beforeEach(() => {
    redis = makeMockRedis();
    store = new RedisStore(redis as unknown as Redis);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('satisfies the IRateLimitStore interface', () => {
    expect(store).toBeDefined();
  });

  // ---------------------------------------------------------------------------
  // increment
  // ---------------------------------------------------------------------------

  describe('increment', () => {
    it('calls INCR with the correct key', async () => {
      redis.incr.mockResolvedValue(1);
      redis.expire.mockResolvedValue(1);

      await store.increment('rl:user:1', 60);

      expect(redis.incr).toHaveBeenCalledWith('rl:user:1');
    });

    it('sets EXPIRE only on the first increment (count === 1)', async () => {
      redis.incr.mockResolvedValue(1);
      redis.expire.mockResolvedValue(1);

      const result = await store.increment('rl:user:1', 60);

      expect(result).toBe(1);
      expect(redis.expire).toHaveBeenCalledTimes(1);
      expect(redis.expire).toHaveBeenCalledWith('rl:user:1', 60);
    });

    it('does not call EXPIRE on subsequent increments (count > 1)', async () => {
      redis.incr.mockResolvedValue(2);

      const result = await store.increment('rl:user:1', 60);

      expect(result).toBe(2);
      expect(redis.expire).not.toHaveBeenCalled();
    });

    it('does not call EXPIRE for any count above 1', async () => {
      for (const count of [3, 10, 100, 999]) {
        jest.clearAllMocks();
        redis.incr.mockResolvedValue(count);

        await store.increment('rl:user:1', 60);

        expect(redis.expire).not.toHaveBeenCalled();
      }
    });

    it('returns the value reported by Redis INCR', async () => {
      redis.incr.mockResolvedValue(7);

      const result = await store.increment('rl:user:1', 30);

      expect(result).toBe(7);
    });
  });

  // ---------------------------------------------------------------------------
  // get
  // ---------------------------------------------------------------------------

  describe('get', () => {
    it('returns the stored string value', async () => {
      redis.get.mockResolvedValue('42');

      expect(await store.get('rl:user:1')).toBe('42');
      expect(redis.get).toHaveBeenCalledWith('rl:user:1');
    });

    it('returns null for a missing key', async () => {
      redis.get.mockResolvedValue(null);

      expect(await store.get('missing')).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // set
  // ---------------------------------------------------------------------------

  describe('set', () => {
    it('calls SET with the EX option', async () => {
      redis.set.mockResolvedValue('OK');

      await store.set('key:1', 'value', 30);

      expect(redis.set).toHaveBeenCalledWith('key:1', 'value', 'EX', 30);
    });
  });

  // ---------------------------------------------------------------------------
  // del
  // ---------------------------------------------------------------------------

  describe('del', () => {
    it('calls DEL with a single key', async () => {
      redis.del.mockResolvedValue(1);

      await store.del('key:1');

      expect(redis.del).toHaveBeenCalledWith('key:1');
    });

    it('calls DEL with multiple keys spread as individual arguments', async () => {
      redis.del.mockResolvedValue(2);

      await store.del('key:1', 'key:2');

      expect(redis.del).toHaveBeenCalledWith('key:1', 'key:2');
    });

    it('does not call DEL when zero keys are provided', async () => {
      await store.del();

      expect(redis.del).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // setNX
  // ---------------------------------------------------------------------------

  describe('setNX', () => {
    it('uses the atomic SET … NX EX command', async () => {
      redis.set.mockResolvedValue('OK');

      await store.setNX('key:1', 'value', 60);

      expect(redis.set).toHaveBeenCalledWith('key:1', 'value', 'EX', 60, 'NX');
    });

    it('returns true when Redis confirms the key was written (OK)', async () => {
      redis.set.mockResolvedValue('OK');

      expect(await store.setNX('key:1', 'value', 60)).toBe(true);
    });

    it('returns false when Redis indicates the key already existed (null)', async () => {
      redis.set.mockResolvedValue(null);

      expect(await store.setNX('key:1', 'value', 60)).toBe(false);
    });
  });
});

```

---

### `jest.config.js`

```javascript
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/**/*.spec.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.test.json' }],
  },
};

```

---

### `package.json`

```json
{
  "name": "@wazobiatech/rate-limit",
  "version": "0.1.0",
  "description": "Production-grade rate limiting store interface for NestJS, Express, and Node.js",
  "license": "MIT",
  "sideEffects": false,
  "main": "./dist/index.js",
  "module": "./dist/index.mjs",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "import": {
        "types": "./dist/index.d.mts",
        "default": "./dist/index.mjs"
      },
      "require": {
        "types": "./dist/index.d.ts",
        "default": "./dist/index.js"
      }
    }
  },
  "files": [
    "dist"
  ],
  "engines": {
    "node": ">=16"
  },
  "scripts": {
    "build": "tsup",
    "dev": "tsup --watch",
    "test": "jest",
    "test:watch": "jest --watch",
    "typecheck": "tsc --noEmit"
  },
  "peerDependencies": {
    "@nestjs/common": ">=9",
    "@nestjs/graphql": ">=10",
    "express": ">=4",
    "ioredis": ">=5"
  },
  "peerDependenciesMeta": {
    "@nestjs/common": {
      "optional": true
    },
    "@nestjs/graphql": {
      "optional": true
    },
    "express": {
      "optional": true
    },
    "ioredis": {
      "optional": true
    }
  },
  "devDependencies": {
    "@types/jest": "^29.5.12",
    "@types/node": "^20.14.0",
    "ioredis": "^5.4.1",
    "jest": "^29.7.0",
    "ts-jest": "^29.1.5",
    "tsup": "^8.1.0",
    "typescript": "^5.4.5"
  }
}

```

---

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "esModuleInterop": true,
    "allowSyntheticDefaultImports": true,
    "skipLibCheck": true,
    "lib": ["ES2020"]
  },
  "include": ["src"],
  "exclude": ["node_modules", "dist", "tests"]
}

```

---

### `tsconfig.test.json`

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "module": "CommonJS",
    "moduleResolution": "node",
    "outDir": "./dist-test"
  },
  "include": ["src", "tests"]
}

```

---

### `tsup.config.ts`

```typescript
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2020',
  splitting: false,
  treeshake: true,
});

```

