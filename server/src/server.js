import mongoose from 'mongoose';
import pino from 'pino';
import { loadEnv } from './config/env.js';
import { connectAdvice, uriProblem } from './database/problems.js';
import { connectRedis } from './realtime/redis.js';
import { startRuntime } from './runtime.js';

let env;
try {
  env = loadEnv();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const log = pino({ level: env.LOG_LEVEL, redact: ['req.headers.authorization', '*.password', '*.token'] });

const problem = uriProblem(env.MONGODB_URI);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const redis = env.REDIS_URL ? connectRedis(env.REDIS_URL, log) : null;
let runtime;
try {
  runtime = await startRuntime({ env, log, redis, dbName: env.MONGODB_URI.match(/\/\/[^/]+\/([^?]+)/)?.[1] ?? 'krikbuzz' });
} catch (err) {
  const advice = connectAdvice(err);
  if (!advice) throw err;
  log.fatal({ error: err.name, code: err.code }, advice);
  process.exit(1);
}
log.info({ port: runtime.port, role: env.ROLE, ai: env.AI_PROVIDER }, 'Krikbuzz Live is running');

let stopping = false;
// The driver reconnects by itself, and the match carries on where it stopped. These lines say when.
mongoose.connection.on('disconnected', () => { if (!stopping) log.warn('lost the connection to MongoDB; reconnecting'); });
mongoose.connection.on('reconnected', () => log.info('connected to MongoDB again'));

async function shutdown(signal, code = 0) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  await runtime.close().catch((err) => log.error({ err }, 'shutdown error'));
  process.exit(code);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => { log.fatal({ err }, 'unhandled rejection'); shutdown('unhandledRejection', 1); });
