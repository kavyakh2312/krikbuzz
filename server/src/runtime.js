import http from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { startCommunity, upgradesFor } from './community/index.js';
import { MemoryRateLimiter, RedisRateLimiter } from './common/rateLimit.js';
import { connectDb } from './database/models.js';
import { AiProvider } from './modules/ai/provider.js';
import { AskService } from './modules/ai/ask.js';
import { CommentaryService } from './modules/ai/commentary.js';
import { DailyUse } from './modules/ai/dailyUse.js';
import { Moderator } from './modules/ai/moderation.js';
import { SummaryService } from './modules/ai/summary.js';
import { AuthService } from './modules/auth/auth.js';
import { ChatService } from './modules/chat/chat.js';
import { MATCHES } from './modules/cricket/teams.js';
import { ReplayCache } from './modules/matches/ballLog.js';
import { Cleaner } from './modules/matches/cleanup.js';
import { ensureMatch, MatchService } from './modules/matches/match.service.js';
import { PredictionService } from './modules/predictions/predictions.js';
import { PushService } from './modules/push/push.js';
import { Bus } from './realtime/bus.js';
import { Hub } from './realtime/hub.js';
import { MatchRunner } from './simulator/runner.js';

/** Wire everything together. Tests call this too, so they exercise the real app. */
export async function startRuntime({ env, log, dbName, redis, aiCall, runner: runSimulator = env.ROLE !== 'web', listen = env.ROLE !== 'worker' }) {
  await connectDb(env.MONGODB_URI, dbName);
  for (const { id, ...m } of MATCHES) await ensureMatch(id, m);

  const bus = new Bus({ pub: redis?.pub, sub: redis?.sub, log });
  await bus.start();
  const limiter = redis ? new RedisRateLimiter(redis.pub) : new MemoryRateLimiter();
  const use = new DailyUse({ limit: env.AI_REQUESTS_PER_DAY, log });
  await use.load();
  const ai = new AiProvider(env, { log, call: aiCall, use });
  const auth = new AuthService({ secret: env.JWT_SECRET, limiter });
  await auth.ensureAdmin(env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
  const push = new PushService({ log, subject: env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL });
  await push.init();
  const matches = new MatchService({ bus, log });
  const predictions = new PredictionService({ bus, log });
  const chat = new ChatService({ bus, limiter, moderator: new Moderator({ ai, log }) });
  const ask = new AskService({ ai, log });
  const replay = new ReplayCache();
  const hub = listen ? new Hub({ bus, log, replay }) : null;

  const runners = [];
  if (runSimulator) {
    const commentary = new CommentaryService({ ai, bus, log });
    const summaries = new SummaryService({ ai, bus, log });
    const cleaner = new Cleaner({ days: env.KEEP_DAYS });
    // Only `demo` promises a ball every 3 seconds. `feature` leaves time to watch each one.
    const pace = {
      demo: { intervalMs: env.BALL_INTERVAL_MS },
      feature: { intervalMs: env.SIMULATOR_BALL_INTERVAL_MS, overBreakMs: env.SIMULATOR_OVER_BREAK_MS },
    };
    for (const { id, teams } of MATCHES) {
      runners.push(new MatchRunner({ matchId: id, teams, matches, predictions, push, hub, bus, log, commentary, summaries, cleaner, ...pace[id] }));
    }
    await Promise.all(runners.map((r) => r.start()));
  }
  const runner = runners[0] ?? null;

  const community = listen ? startCommunity({ env, log, auth, limiter, redis, dbName, mainAi: ai, aiCall }) : null;
  let server = null;
  if (listen) {
    const status = () => ({ simulator: runner?.status() ?? null, ai: { provider: env.AI_PROVIDER, available: ai.available }, redis: Boolean(redis) });
    const app = createApp({ env, log, auth, limiter, matches, predictions, chat, ask, push, hub, replay, status, community });
    server = http.createServer(app);
    hub.attach(upgradesFor(server, community));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(env.PORT, resolve);
    });
  }

  let closing = null;
  const close = () => {
    closing ??= (async () => {
      await Promise.all(runners.map((r) => r.stop())); // steps down, so another instance takes over on the next beat
      hub?.close();
      await community?.close();
      if (server) await new Promise((r) => { server.close(r); setTimeout(() => server.closeAllConnections(), 1500).unref(); });
      limiter.close();
      redis?.pub.disconnect();
      redis?.sub.disconnect();
      await mongoose.disconnect();
    })();
    return closing;
  };
  return { server, port: server?.address().port, bus, hub, runner, matches, predictions, auth, ai, chat, ask, push, limiter, community, close };
}
