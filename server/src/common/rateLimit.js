import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.js';

/** Sliding window: at most `limit` hits in any `windowMs`. Exact, not bucketed. */
export class MemoryRateLimiter {
  constructor(now = Date.now) {
    this.now = now;
    this.hits = new Map();
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  async hit(key, limit, windowMs) {
    const t = this.now();
    const entry = this.hits.get(key) ?? { times: [], windowMs };
    entry.times = entry.times.filter((x) => x > t - windowMs);
    if (entry.times.length >= limit) return { ok: false, retryMs: entry.times[0] + windowMs - t };
    entry.times.push(t);
    this.hits.set(key, entry);
    return { ok: true, retryMs: 0 };
  }

  sweep() {
    const t = this.now();
    for (const [k, e] of this.hits) if (e.times.at(-1) <= t - e.windowMs) this.hits.delete(k);
  }

  close() {
    clearInterval(this.sweeper);
  }
}

const LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return tonumber(first[2]) + ARGV[2] - ARGV[1]
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 0`;

/** The same rule shared by every instance. While Redis can't answer, each instance keeps it by itself. */
export class RedisRateLimiter {
  constructor(redis, { patienceMs = 500 } = {}) {
    this.redis = redis;
    this.patienceMs = patienceMs;
    this.own = new MemoryRateLimiter();
  }

  async hit(key, limit, windowMs) {
    const wait = await this.#shared(key, limit, windowMs);
    if (wait > 0) return { ok: false, retryMs: wait };
    // Counted here as well, so losing Redis doesn't hand everyone a fresh allowance.
    const own = await this.own.hit(key, limit, windowMs);
    return wait === null ? own : { ok: true, retryMs: 0 };
  }

  /** How long to wait, or null if Redis is away. Nobody is held up while it is. */
  async #shared(key, limit, windowMs) {
    if (this.redis.status !== 'ready') return null;
    let timer;
    const tooLong = new Promise((resolve) => { timer = setTimeout(resolve, this.patienceMs, null); });
    const answer = this.redis.eval(LUA, 1, `rl:${key}`, Date.now(), windowMs, limit, randomUUID()).then(Number, () => null);
    const wait = await Promise.race([answer, tooLong]);
    clearTimeout(timer);
    return wait;
  }

  close() {
    this.own.close();
  }
}

export async function enforceLimit(limiter, key, limit, windowMs, message) {
  const r = await limiter.hit(key, limit, windowMs);
  if (!r.ok) throw new HttpError(429, 'rate_limited', message, { retryAfter: Math.max(1, Math.ceil(r.retryMs / 1000)) });
}
