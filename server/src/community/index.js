import { Router } from 'express';
import mongoose from 'mongoose';
import { HttpError } from '../common/errors.js';
import { AiProvider } from '../modules/ai/provider.js';
import { Bus } from '../realtime/bus.js';
import { CommunityAsk } from './ask.js';
import { CommunityCommentary } from './commentary.js';
import { CommunityLive } from './live.js';
import { communityModels } from './models.js';
import { communityRouter } from './routes.js';
import { CommunityService } from './service.js';

/**
 * Friendly matches, on a database, an event channel and a live address of their own.
 * Nothing here can hold up or break the main matches: it starts beside them, and if its
 * database is missing or down, only this part is off.
 */
export function startCommunity({ env, log, auth, limiter, redis, dbName, mainAi, aiCall }) {
  const own = env.COMMUNITY_MONGODB_URI;
  const uri = own ?? (env.NODE_ENV === 'production' ? null : env.MONGODB_URI);
  const off = Router();
  off.get('/matches', (_req, res) => res.json({ enabled: false, live: { matches: [] }, upcoming: { matches: [] }, completed: { matches: [] } }));
  off.use(() => { throw new HttpError(503, 'community_off', 'Friendly matches aren’t available right now.'); });

  const c = { router: (req, res, next) => (c.on ?? off)(req, res, next), on: null, live: null, service: null, ready: Promise.resolve(false), close: async () => {} };
  if (!uri) { log.info('friendly matches are off: COMMUNITY_MONGODB_URI is not set'); return c; }

  // Its own subscriber: two buses on one connection would hear each other.
  const sub = redis?.sub.duplicate?.();
  sub?.on('error', (err) => log.warn({ err: err.message }, 'community redis error'));
  const bus = new Bus({ pub: redis?.pub, sub, log, channel: 'kb:community' });
  const connection = mongoose.createConnection();
  connection.on('error', (err) => log.warn({ err: err.message }, 'community database error'));
  let sweeper;
  let again;
  let closed = false;
  c.close = async () => {
    closed = true;
    clearInterval(sweeper);
    clearTimeout(again);
    c.commentary?.stop();
    c.live?.close();
    sub?.disconnect();
    await connection.close().catch(() => {});
  };
  const start = () => (async () => {
    await connection.openUri(uri, { ...(!own && { dbName: `${dbName}_community` }), serverSelectionTimeoutMS: 10_000, maxPoolSize: 15 });
    const models = communityModels(connection);
    await Promise.all(Object.values(models).map((m) => m.init()));
    await bus.start();
    c.service = new CommunityService({ models, bus, log });
    c.live = new CommunityLive({ service: c.service, auth, bus, log });
    c.on = communityRouter({ service: c.service, auth, limiter, ask: new CommunityAsk({ service: c.service }) });
    // An AI of its own, so a limit it runs into never pauses the main matches' AI.
    c.commentary = new CommunityCommentary({ service: c.service, ai: new AiProvider(env, { log, call: aiCall, use: mainAi.use }), main: mainAi, log });
    c.commentary.start();
    sweeper = setInterval(() => c.service.closeForgotten().catch((err) => log.warn({ err: err.message }, 'could not look for forgotten matches')), 600_000);
    sweeper.unref();
    return true;
  })().catch((err) => {
    if (closed) return false;
    log.error({ err: err.message }, 'friendly matches are off: their database can’t be reached. Trying again in 30 seconds');
    again = setTimeout(start, 30_000);
    again.unref();
    return false;
  });
  c.ready = start();
  return c;
}

/** Sends live connections for friendly matches here, and every other one where it always went. */
export const upgradesFor = (server, community) => ({
  on: (event, listener) => server.on(event, (req, socket, head) => {
    if (event === 'upgrade' && community.live && req.url.split('?')[0] === '/ws/community') community.live.accept(req, socket, head);
    else listener(req, socket, head);
  }),
});
