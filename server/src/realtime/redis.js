import { Redis } from 'ioredis';

/** Two connections, because one that listens can't also send. */
export function connectRedis(url, log) {
  const make = () => {
    const client = new Redis(url, { maxRetriesPerRequest: 2 });
    client.on('error', (err) => log.warn({ err: err.message }, 'redis error'));
    return client;
  };
  return { pub: make(), sub: make() };
}
