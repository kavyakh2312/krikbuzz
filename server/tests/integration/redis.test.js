import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisRateLimiter } from '../../src/common/rateLimit.js';
import { CommunityService } from '../../src/community/service.js';
import { Commentary, InningsRecord } from '../../src/database/models.js';
import { ChatService } from '../../src/modules/chat/chat.js';
import { MatchService } from '../../src/modules/matches/match.service.js';
import { Bus } from '../../src/realtime/bus.js';
import { connectRedis } from '../../src/realtime/redis.js';
import { boot, connect, until } from '../helpers.js';
import { RedisStandIn } from '../redisStandIn.js';

/*
 * Two servers and the Redis between them, when it goes away and comes back. The app under
 * test is one server. "The other server" is the same code on connections of its own.
 * Redis itself is a stand-in (see redisStandIn.js).
 */

const log = pino({ level: 'silent' });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const timed = async (f) => { const t = Date.now(); const value = await f(); return { value, ms: Date.now() - t }; };
const clients = [];
const link = (url) => { const c = connectRedis(url, log); clients.push(c); return c; };

let redis;
let app;
let other; // { bus, chat, matches, community }
beforeAll(async () => {
  redis = await new RedisStandIn().start();
  app = await boot({ redis: link(redis.url) });
  expect(await app.community.ready).toBe(true);
  const [main, friendly] = [link(redis.url), link(redis.url)];
  const bus = new Bus({ ...main, log });
  const communityBus = new Bus({ ...friendly, log, channel: 'kb:community' });
  await Promise.all([bus.start(), communityBus.start()]);
  other = {
    bus,
    matches: new MatchService({ bus, log }),
    chat: new ChatService({ bus, limiter: { hit: async () => ({ ok: true }) }, moderator: { check: async () => ({ blocked: false, by: 'filter' }) } }),
    community: new CommunityService({ models: app.community.service.models, bus: communityBus, log }),
  };
});
afterAll(async () => {
  await app.close();
  for (const c of clients) { c.pub.disconnect(); c.sub.disconnect(); }
  await redis.stop();
});
const down = () => redis.stop();
const up = async () => { await redis.start(); await until(() => redis.listeners('kb:events') === 2 && redis.listeners('kb:community') === 2); };

describe('limits shared by two servers', () => {
  // Patient, so a busy test machine can't turn these into the case where Redis is too slow: that has a test of its own.
  const pair = () => [link(redis.url), link(redis.url)].map(({ pub }) => new RedisRateLimiter(pub, { patienceMs: 10_000 }));
  const burst = async (limiters, key, n) => (await Promise.all(Array.from({ length: n }, (_, i) => limiters[i % limiters.length].hit(key, 5, 10_000)))).filter((r) => r.ok).length;

  it('count together: 5 of 40 at the same moment', async () => {
    const both = pair();
    await until(() => both.every((l) => l.redis.status === 'ready'));
    expect(await burst(both, 'chat:x', 40)).toBe(5);
    expect(await both[0].hit('chat:x', 5, 10_000)).toMatchObject({ ok: false });
  });

  it('while Redis is gone, each server keeps the limit by itself and answers at once', async () => {
    const both = pair();
    await until(() => both.every((l) => l.redis.status === 'ready'));
    expect(await burst(both, 'chat:y', 3)).toBe(3); // two through the first server, one through the second
    await down();
    await until(() => both.every((l) => l.redis.status !== 'ready'));
    const { value, ms } = await timed(() => burst([both[0]], 'chat:y', 20));
    expect(value).toBe(3); // it remembers the two it let through before
    expect(ms).toBeLessThan(200);
    await wait(1500); // the client now waits longer between its own tries, which must not slow anyone
    expect((await timed(() => both[1].hit('chat:z', 5, 10_000))).ms).toBeLessThan(200);
    await up();
    await until(() => both.every((l) => l.redis.status === 'ready'));
    expect(await burst(both, 'chat:new', 40)).toBe(5);
  });

  it('a Redis that is connected but never answers costs half a second, not the request', async () => {
    const one = new RedisRateLimiter(link(redis.url).pub);
    await until(() => one.redis.status === 'ready');
    redis.silent = true;
    const { value, ms } = await timed(() => one.hit('chat:s', 5, 10_000));
    redis.silent = false;
    expect(value.ok).toBe(true);
    expect(ms).toBeLessThan(1000);
  });
});

describe('while Redis is gone', () => {
  let fan;
  let viewer;
  const chats = (c) => c.all.filter((m) => m.type === 'chat').map((m) => m.message.text);
  beforeAll(async () => { await app.bowl(8); });
  beforeEach(async () => {
    fan = await app.fan('Farhan');
    viewer = app.ws('matchId=demo');
    await until(() => viewer.all.some((m) => m.type === 'welcome'));
    await down();
  });
  afterEach(async () => { viewer.close(); if (!redis.server.listening) await up(); });

  it('nobody is refused: signing up, logging in, chatting, predicting and asking all work', async () => {
    const people = await app.api.post('/api/auth/signup').send({ email: 'during@test.example', password: 'secret123', name: 'During' });
    expect(people.status).toBe(201);
    expect((await app.api.post('/api/auth/login').send({ email: 'during@test.example', password: 'secret123' })).status).toBe(200);
    const said = [];
    for (let i = 0; i < 6; i += 1) said.push((await app.api.post('/api/matches/demo/chat').set(fan.auth).send({ text: `Lovely over ${i}` })).status);
    expect(said).toEqual([201, 201, 201, 201, 201, 429]);
    const { match } = (await app.api.get('/api/matches/demo')).body;
    expect((await app.api.post('/api/matches/demo/predictions').set(fan.auth).send({ ...match.nextPrediction, bucket: '6-10' })).status).toBeLessThan(300);
    expect((await app.api.post('/api/matches/demo/ask').set(fan.auth).send({ question: 'what is the score' })).status).toBe(200);
  });

  it('what people said on the other server arrives when Redis is back, and nothing arrives twice', async () => {
    const user = { _id: fan.user.id, name: 'Farhan' };
    await other.chat.post(user, 'demo', { text: 'from the other side' });
    await app.chat.post(user, 'demo', { text: 'from this side' });
    await wait(1200);
    expect(chats(viewer)).toEqual(['from this side']);
    await up();
    await until(() => chats(viewer).length >= 2);
    await other.chat.post(user, 'demo', { text: 'after' });
    await until(() => chats(viewer).includes('after'));
    await wait(300);
    expect(chats(viewer)).toEqual(['from this side', 'from the other side', 'after']);
  });

  it('so do lines of commentary and an innings summary', async () => {
    const ball = await other.matches.bowl('demo');
    await until(() => viewer.balls.length === 1);
    await Commentary.updateOne({ matchId: 'demo', seq: ball.seq }, { $set: { text: 'A line from the other server.', source: 'ai' } }, { upsert: true });
    other.bus.publish({ type: 'commentary', matchId: 'demo', ballSeq: ball.seq, text: 'A line from the other server.', source: 'ai' });
    const summary = { headline: 'Done.', highlights: ['One.'], source: 'auto' };
    await InningsRecord.create({ matchId: 'demo', loop: 99, innings: 1, seq: ball.seq, card: { team: 'Jaipur' }, summary });
    await wait(1200);
    await up();
    const lines = () => viewer.all.filter((m) => m.type === 'commentary' && m.ballSeq === ball.seq);
    const summaries = () => viewer.all.filter((m) => m.type === 'innings_summary');
    await until(() => lines().length && summaries().length);
    // The other server's client keeps an unsent message for up to 10 seconds, so it can still arrive after we looked it up.
    other.bus.publish({ type: 'commentary', matchId: 'demo', ballSeq: ball.seq, text: 'A line from the other server.', source: 'ai' });
    other.bus.publish({ type: 'innings_summary', matchId: 'demo', summary: { ...summary, seq: ball.seq } });
    await wait(300);
    expect(lines().map((m) => m.text)).toEqual(['A line from the other server.']);
    expect(summaries().map((m) => m.summary.headline)).toEqual(['Done.']);
    const late = app.ws(`matchId=demo&since=${ball.seq - 1}`); // and those who join later see it on the ball
    await until(() => late.balls.length === 1);
    expect(late.balls[0].commentary.text).toBe('A line from the other server.');
    late.close();
    await InningsRecord.deleteOne({ loop: 99 });
  });

  it('a friendly match still moves, and someone removed on the other server is shown the door', async () => {
    const owner = await app.fan('Olivia');
    const as = (who, method, path, body) => app.api[method](`/api/community${path}`).set(who.auth).send(body);
    const squad = (id) => [1, 2].map((i) => ({ id: `${id}${i}`, name: `${id === 'a' ? 'Asha' : 'Bilal'} ${i}` }));
    const { id } = (await as(owner, 'post', '/matches', { name: 'Private', visibility: 'private', overs: 2, you: { plays: false }, toss: { winner: 'a', chose: 'bat' }, teams: [{ name: 'Kings', players: squad('a') }, { name: 'Park', players: squad('b') }] }).expect(201)).body.match;
    await as(owner, 'post', `/matches/${id}/publish`, {}).expect(200);
    const { secret } = (await as(owner, 'post', `/matches/${id}/invites`, { role: 'viewer' }).expect(201)).body.invite;
    await as(fan, 'post', '/invites/accept', { secret }).expect(200);
    const c = connect(`ws://127.0.0.1:${app.port}/ws/community`);
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'watch', matchId: id, since: 0, token: fan.token }));
    await until(() => c.all.some((m) => m.type === 'hello'));
    const user = { _id: owner.user.id };
    await other.community.score(id, user, { base: 0, events: [{ id: randomUUID(), event: { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' } }] });
    await until(() => c.all.some((m) => m.type === 'event'), 6000);
    const { members } = await app.community.service.models.Match.findById(id).lean();
    await other.community.removeMember(id, user, members[0].id);
    expect(await Promise.race([c.closed, wait(6000)])).toBe(4403);
  });
});

it('a server started while Redis is away runs, then joins the others when it appears', async () => {
  await down();
  const { value: late, ms } = await timed(() => boot({ redis: link(redis.url) }));
  expect(ms).toBeLessThan(15_000);
  expect((await late.api.get('/api/health')).body).toEqual({ status: 'ok' });
  await redis.start();
  await until(() => redis.listeners('kb:events') === 3);
  const viewer = late.ws('matchId=demo');
  await until(() => viewer.all.some((m) => m.type === 'welcome'));
  other.bus.publish({ type: 'chat', matchId: 'demo', message: { id: 'hello', text: 'hello' } });
  await until(() => viewer.all.some((m) => m.type === 'chat'));
  viewer.close();
  await late.rt.server.close();
});

it('leaves nothing behind: a closed server is no longer listening', async () => {
  expect(redis.listeners('kb:events')).toBeGreaterThan(0);
  const c = link(redis.url);
  const bus = new Bus({ ...c, log });
  await bus.start();
  const before = redis.listeners('kb:events');
  c.sub.disconnect();
  await until(() => redis.listeners('kb:events') === before - 1);
});
