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
