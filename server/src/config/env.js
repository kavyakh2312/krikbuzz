import { z } from 'zod';

const blank = (v) => (v === '' ? undefined : v);
const opt = (schema) => z.preprocess(blank, schema);

const schema = z.object({
  NODE_ENV: opt(z.enum(['development', 'test', 'production']).default('development')),
  PORT: opt(z.coerce.number().int().min(0).default(4000)),
  ROLE: opt(z.enum(['all', 'web', 'worker']).default('all')),
  LOG_LEVEL: opt(z.string().default('info')),
  MONGODB_URI: opt(z.string().optional()),
  COMMUNITY_MONGODB_URI: opt(z.string().optional()), // friendly matches; without it they are off in production
  REDIS_URL: opt(z.string().optional()),
  JWT_SECRET: opt(z.string().optional()),
  ADMIN_EMAIL: opt(z.email().optional()),
  ADMIN_PASSWORD: opt(z.string().min(8).optional()),
  CORS_ORIGINS: opt(z.string().default('')),
  PUBLIC_URL: opt(z.url().optional()),
  RENDER_EXTERNAL_URL: opt(z.url().optional()), // set by Render
  BALL_INTERVAL_MS: opt(z.coerce.number().int().min(50).max(3000).default(2250)),
  SIMULATOR_BALL_INTERVAL_MS: opt(z.coerce.number().int().min(50).max(60_000).default(10_000)),
  SIMULATOR_OVER_BREAK_MS: opt(z.coerce.number().int().min(50).max(120_000).default(18_000)),
  KEEP_DAYS: opt(z.coerce.number().min(0).default(2)), // balls older than this are deleted; 0 keeps them all
  AI_PROVIDER: opt(z.enum(['gemini', 'openai', 'none']).optional()),
  GEMINI_API_KEY: opt(z.string().optional()),
  GEMINI_MODEL: opt(z.string().default('gemini-3.5-flash-lite')),
  AI_BASE_URL: opt(z.string().optional()),
  AI_API_KEY: opt(z.string().optional()),
  AI_MODEL: opt(z.string().optional()),
  AI_REQUESTS_PER_DAY: opt(z.coerce.number().int().min(0).default(500)), // the key's daily limit; 0 for none
  AI_TIMEOUT_MS: opt(z.coerce.number().int().default(8000)),
});

/** Parse and validate configuration. Throws with every problem listed, never with a value. */
export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  const problems = parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  const env = parsed.success ? parsed.data : null;
  if (env) {
    if (env.NODE_ENV === 'production') {
      if (!env.MONGODB_URI) problems.push('MONGODB_URI is required in production');
      if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be at least 32 characters in production');
    }
    else if (env.MONGODB_URI && !env.JWT_SECRET && !/@?(127\.0\.0\.1|localhost)[:/]/.test(env.MONGODB_URI)) {
      problems.push('JWT_SECRET is required when MONGODB_URI is not on this machine');
    }
    if (env.ROLE !== 'all' && !env.REDIS_URL) problems.push(`ROLE=${env.ROLE} needs REDIS_URL so live events cross processes`);
    if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) problems.push('AI_PROVIDER=gemini needs GEMINI_API_KEY');
    if (env.AI_PROVIDER === 'openai' && !(env.AI_BASE_URL && env.AI_MODEL)) problems.push('AI_PROVIDER=openai needs AI_BASE_URL and AI_MODEL');
  }
  if (problems.length) throw new Error(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
  return {
    ...env,
    JWT_SECRET: env.JWT_SECRET ?? 'development-only-secret-never-used-in-production',
    AI_PROVIDER: env.AI_PROVIDER ?? (env.GEMINI_API_KEY ? 'gemini' : env.AI_BASE_URL && env.AI_MODEL ? 'openai' : 'none'),
    corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  };
}
