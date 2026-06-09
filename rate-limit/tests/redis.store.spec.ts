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
