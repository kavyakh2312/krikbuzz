import { existsSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { InningsRecord, Match } from './database/models.js';
import { errorHandler, HttpError, parse } from './common/errors.js';
import { enforceLimit } from './common/rateLimit.js';
import { getMatch, publicMatch, publicMatchDetail } from './modules/matches/match.service.js';
import { loopStart, readBalls } from './modules/matches/ballLog.js';
import { publicSummary } from './modules/ai/summary.js';
import { OUTCOMES } from './modules/cricket/generator.js';
import { predictionBody } from './modules/predictions/predictions.js';
import { subscriptionBody } from './modules/push/push.js';

const CLIENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');

const seqParam = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ballsQuery = z.object({ since: seqParam.default(0) });
const feedQuery = z.object({ scope: z.enum(['recent', 'loop']).default('recent') });
const pageQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });
const askBody = z.object({ question: z.string().trim().min(2, 'ask a question first').max(300, 'must be at most 300 characters') });
const simulateBody = z.object({ balls: z.number().int().min(1).max(30).default(1), outcome: z.enum(OUTCOMES).optional() });

export function createApp({ env, log, auth, limiter, matches, predictions, chat, ask, push, hub, replay, status, community }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'], connectSrc: ["'self'", 'ws:', 'wss:'], frameAncestors: ["'none'"],
        upgradeInsecureRequests: env.NODE_ENV === 'production' ? [] : null,
      },
    },
  }));
  if (env.corsOrigins.length) app.use('/api', cors({ origin: env.corsOrigins }));
  app.use(compression());
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', auth.router());

  const api = express.Router();
  api.get('/', async (_req, res) => {
    res.json({ matches: (await Match.find().sort({ _id: 1 }).limit(50).lean()).map(publicMatch) });
  });

  api.get('/:id', async (req, res) => res.json({ match: publicMatchDetail(await getMatch(req.params.id)) }));

  // The contract: every ball after `since`, with no cap. Since 0 is the whole history, as far back as it is kept.
  api.get('/:id/balls', async (req, res) => {
    const match = await getMatch(req.params.id);
    const since = Math.max(parse(ballsQuery, req.query).since, match.cleared?.upTo ?? 0);
    async function* body() {
      yield '{"balls":[';
      for (let cursor = since; ;) {
        const page = await replay.read(match._id, cursor, match.seq);
        if (!page.length) break;
        yield (cursor === since ? '' : ',') + page.map((b) => b.raw).join(',');
        cursor = page.at(-1).seq;
      }
      yield ']}';
    }
    // Streamed a page at a time, so a long catch-up never sits in memory.
    res.type('json');
    await pipeline(Readable.from(body()), res).catch((err) => {
      if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err; // the reader just left
    });
  });

  // Bounded history for our own screens: the latest 120 balls, or the current loop.
  api.get('/:id/feed', async (req, res) => {
    const match = await getMatch(req.params.id);
    const { scope } = parse(feedQuery, req.query);
    const from = scope === 'loop' ? await loopStart(match._id, match.state.loop) : Math.max(0, match.seq - 120);
    res.json({ balls: await readBalls(match._id, from, { upTo: match.seq, limit: 1000 }) });
  });

  api.get('/:id/summaries', async (req, res) => {
    const rows = await InningsRecord.find({ matchId: req.params.id, summary: { $ne: null } }).sort({ seq: -1 }).limit(4).lean();
    res.json({ summaries: rows.map(publicSummary) });
  });

  api.post('/:id/predictions', auth.required, async (req, res) => {
    await enforceLimit(limiter, `predict:${req.user._id}`, 60, 60_000, 'Too many predictions at once. Wait a moment.');
    await getMatch(req.params.id);
    res.status(201).json({ prediction: await predictions.place(req.user, req.params.id, parse(predictionBody, req.body)) });
  });
  api.get('/:id/predictions/me', auth.required, async (req, res) => {
    res.json({ predictions: await predictions.history(req.user._id, req.params.id) });
  });
  api.get('/:id/leaderboard', auth.optional, async (req, res) => {
    await getMatch(req.params.id);
    res.json(await predictions.leaderboard(req.params.id, { ...parse(pageQuery, req.query), userId: req.user?._id }));
  });

  api.get('/:id/chat', async (req, res) => {
    await getMatch(req.params.id);
    res.json({ messages: await chat.history(req.params.id) });
  });
  api.post('/:id/chat', auth.required, async (req, res) => {
    await getMatch(req.params.id);
    res.status(201).json({ message: await chat.post(req.user, req.params.id, req.body) });
  });

  api.post('/:id/ask', auth.required, async (req, res) => {
    const { question } = parse(askBody, req.body);
    await enforceLimit(limiter, `ask:${req.user._id}`, 20, 60_000, 'You can ask 20 questions a minute.');
    res.json(await ask.answer(await getMatch(req.params.id), question));
  });

  api.post('/:id/simulate', auth.admin, async (req, res) => {
    const { balls, outcome } = parse(simulateBody, req.body);
    await getMatch(req.params.id);
    const bowled = [];
    for (let i = 0; i < balls; i += 1) bowled.push(await matches.bowl(req.params.id, { force: outcome }));
    log.info({ admin: String(req.user._id), balls, outcome }, 'admin simulated balls');
    res.json({ ok: true, balls: bowled });
  });

  api.post('/:id/push', auth.required, async (req, res) => {
    await enforceLimit(limiter, `push:${req.user._id}`, 20, 60_000, 'Too many changes at once. Wait a moment.');
    await getMatch(req.params.id);
    await push.subscribe(req.params.id, parse(subscriptionBody, req.body));
    res.status(201).json({ ok: true });
  });
  api.delete('/:id/push', auth.required, async (req, res) => {
    await enforceLimit(limiter, `push:${req.user._id}`, 20, 60_000, 'Too many changes at once. Wait a moment.');
    await push.unsubscribe(parse(z.object({ endpoint: z.string().max(1000) }), req.body).endpoint);
    res.json({ ok: true });
  });
  app.use('/api/matches', api);
  app.get('/api/push/key', (_req, res) => res.json({ key: push.publicKey }));

  app.get('/api/admin/status', auth.admin, async (_req, res) => {
    const match = await getMatch('demo');
    res.json({
      match: publicMatch(match), viewers: hub?.viewers('demo') ?? 0, storedBalls: match.seq - (match.cleared?.upTo ?? 0),
      uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1e6), ...status(),
    });
  });

  app.use('/api/community', community.router);

  app.use('/api', () => { throw new HttpError(404, 'not_found', 'There is nothing at this address.'); });

  if (existsSync(CLIENT)) {
    app.use(express.static(CLIENT, {
      index: false,
      setHeaders: (res, file) => res.set('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }));
    app.get('/{*path}', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(CLIENT, 'index.html')));
  }
  app.use(errorHandler(log));
  return app;
}
