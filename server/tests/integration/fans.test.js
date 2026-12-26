import mongoose from 'mongoose';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Ball, ChatMessage, Commentary, LeaderboardEntry, Match, OverResult, Prediction, PushSubscription } from '../../src/database/models.js';
import { CommentaryService } from '../../src/modules/ai/commentary.js';
import { AiProvider } from '../../src/modules/ai/provider.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { BUCKETS, PredictionService } from '../../src/modules/predictions/predictions.js';
import { PushService } from '../../src/modules/push/push.js';
import { boot, range, until } from '../helpers.js';

/* Many fans at once: predictions, points, chat and commentary, checked against what is stored. */
const log = pino({ level: 'silent' });
const quiet = { publish() {} };
let t;
beforeAll(async () => { t = await boot(); });
afterAll(() => t.close());
const crowd = async (n, name = 'Fan') => Promise.all(range(1, n).map((i) => t.fan(`${name} ${i}`)));
const predict = (fan, body) => t.api.post('/api/matches/demo/predictions').set(fan.auth).send(body);
const next = async () => (await t.api.get('/api/matches/demo')).body.match.nextPrediction;
const finishOver = async () => { let b; do [b] = await t.bowl(1); while (!b.overComplete && !b.inningsComplete); return b; };
/** The points table as it should be, from the predictions and the balls and nothing else. */
async function recount() {
  const runs = new Map();
  for (const b of await Ball.find({ matchId: 'demo' }).lean()) { const k = `${b.loop} ${b.innings} ${b.over}`; runs.set(k, (runs.get(k) ?? 0) + b.data.runs); }
  const table = new Map();
  for (const p of await Prediction.find({ matchId: 'demo', status: 'scored' }).lean()) {
    const n = runs.get(`${p.loop} ${p.innings} ${p.over}`);
    const right = BUCKETS.indexOf(n <= 5 ? '0-5' : n <= 10 ? '6-10' : '11+');
    const points = [10, 3, 0][Math.abs(BUCKETS.indexOf(p.bucket) - right)];
    expect(p).toMatchObject({ runs: n, points });
    const row = table.get(String(p.userId)) ?? { points: 0, exact: 0, scored: 0 };
    table.set(String(p.userId), { points: row.points + points, exact: row.exact + (points === 10 ? 1 : 0), scored: row.scored + 1 });
  }
  return table;
}
const stored = async () => new Map((await LeaderboardEntry.find({ matchId: 'demo', scored: { $gt: 0 } }).lean()).map((e) => [String(e.userId), { points: e.points, exact: e.exact, scored: e.scored }]));
const sorted = (m) => [...m].sort(([a], [b]) => (a < b ? -1 : 1));

describe('predictions', () => {
  it('while an over is starting: accepted means in before its first ball, refused leaves nothing behind', async () => {
    const fans = await crowd(24, 'Racer');
    for (let round = 0; round < 6; round += 1) {
      const { innings, over } = await next();
      let answers = [];
      const placing = Promise.all(fans.map(async (f, i) => { await new Promise((r) => { setTimeout(r, i * 4); }); return { f, r: await predict(f, { innings, over, bucket: BUCKETS[i % 3] }) }; })).then((r) => { answers = r; });
      const bowling = (async () => { let b; do [b] = await t.bowl(1); while (!(b.over === over && b.innings === innings)); return b; })();
      const first = await bowling;
      await placing;
      const { ts, loop } = await Ball.findOne({ matchId: 'demo', seq: first.seq }).lean();
      const kept = new Map((await Prediction.find({ matchId: 'demo', loop, innings, over }).lean()).map((p) => [String(p.userId), p]));
      for (const { f, r } of answers) {
        expect([201, 409]).toContain(r.status);
        expect(kept.has(f.user.id)).toBe(r.status === 201);
        if (r.status === 201) expect(kept.get(f.user.id).createdAt.getTime()).toBeLessThanOrEqual(ts + 50); // clocks tick in between
      }
      if (!first.overComplete) await finishOver();
    }
  });

  it('three servers settling at once, again and again, give each point once', async () => {
    const fans = await crowd(20, 'Settler');
    const servers = [t.predictions, ...[1, 2].map(() => new PredictionService({ bus: quiet, log }))];
    for (let round = 0; round < 8; round += 1) {
      const upcoming = await next();
      if (upcoming) await Promise.all(fans.map((f, i) => predict(f, { ...upcoming, bucket: BUCKETS[(i + round) % 3] })));
      await finishOver();
      if ((await next())?.over === upcoming?.over) await finishOver();
      await Promise.all(servers.map((s) => s.settle('demo').catch(() => {})));
    }
    await OverResult.updateMany({}, { $set: { settled: false } }); // every server forgot
    await Promise.all(servers.map((s) => s.settle('demo').catch(() => {})));
    await t.predictions.settle('demo');
    const truth = await recount();
    expect(truth.size).toBeGreaterThanOrEqual(20);
    expect(sorted(await stored())).toEqual(sorted(truth));
  });

  it('dying half way through settling loses nothing and doubles nothing', async () => {
    const fans = await crowd(6, 'Unlucky');
    const upcoming = await next();
    await Promise.all(fans.map((f, i) => predict(f, { ...upcoming, bucket: BUCKETS[i % 3] })));
    while ((await next())?.over <= upcoming.over) await t.bowl(1);
    await finishOver();
    const spy = vi.spyOn(LeaderboardEntry, 'bulkWrite').mockRejectedValueOnce(new Error('the server died here'));
    await expect(t.predictions.settle('demo')).rejects.toThrow('died here');
    spy.mockRestore();
    expect(await Prediction.countDocuments({ userId: { $in: fans.map((f) => f.user.id) }, status: 'scored' })).toBe(0); // rolled back together
    await t.predictions.settle('demo');
    expect(sorted(await stored())).toEqual(sorted(await recount()));
  });

  it('dying just after a prediction is stored still leaves somewhere for its points to go', async () => {
    const fan = await t.fan('Cut off');
    const upcoming = await next();
    const real = LeaderboardEntry.updateOne.bind(LeaderboardEntry);
    let stop = false;
    const create = vi.spyOn(Prediction, 'create').mockImplementationOnce(async (doc) => { const p = await new Prediction(doc).save(); stop = true; return p; });
    const update = vi.spyOn(LeaderboardEntry, 'updateOne').mockImplementation((...args) => { if (stop) throw new Error('the server died here'); return real(...args); });
    await predict(fan, { ...upcoming, bucket: '0-5' });
    create.mockRestore();
    update.mockRestore();
    expect(await Prediction.countDocuments({ userId: fan.user.id })).toBe(1);
    while ((await next())?.over <= upcoming.over) await t.bowl(1);
    await finishOver();
    await t.predictions.settle('demo');
    expect(await Prediction.findOne({ userId: fan.user.id }).lean()).toMatchObject({ status: 'scored' });
    expect(sorted(await stored())).toEqual(sorted(await recount()));
  });

  it('ranks are the same every time, on every page, and for the fan who asks, ties included', async () => {
    const ids = range(1, 60).map(() => new mongoose.Types.ObjectId());
    await LeaderboardEntry.insertMany(ids.map((userId, i) => ({ matchId: 'feature', userId, name: `Tied ${i}`, points: (i % 4) * 10, exact: i % 2, scored: 3, lastPointsAt: i % 3 })));
    const page = async (offset, limit) => (await t.api.get(`/api/matches/feature/leaderboard?offset=${offset}&limit=${limit}`).expect(200)).body.leaderboard;
    const all = await page(0, 60);
    expect(all.map((r) => r.rank)).toEqual(range(1, 60));
    expect(await page(0, 60)).toEqual(all);
    expect((await Promise.all(range(0, 5).map((i) => page(i * 10, 10)))).flat()).toEqual(all);
    for (const row of all) expect((await t.predictions.leaderboard('feature', { limit: 1, userId: row.userId })).me).toEqual(row);
  });

  it('the database finds these by index, never by reading everything', async () => {
    const plans = await Promise.all([
      LeaderboardEntry.find({ matchId: 'demo' }).sort({ points: -1, exact: -1, lastPointsAt: 1, _id: 1 }).limit(50).explain('queryPlanner'),
      Prediction.find({ matchId: 'demo', loop: 1, innings: 1, over: 1, status: 'pending' }).explain('queryPlanner'),
      OverResult.find({ matchId: 'demo', settled: false }).explain('queryPlanner'),
      Ball.find({ matchId: 'demo', seq: { $gt: 5 } }).sort({ seq: 1 }).explain('queryPlanner'),
      ChatMessage.find({ matchId: 'demo', status: 'approved' }).sort({ _id: -1 }).limit(50).explain('queryPlanner'),
    ]);
    for (const plan of plans) { const text = JSON.stringify(plan.queryPlanner.winningPlan); expect(text).toContain('IXSCAN'); expect(text).not.toMatch(/COLLSCAN|"stage":"SORT"/); }
  });
});

describe('chat', () => {
  const say = (fan, body, match = 'demo') => t.api.post(`/api/matches/${match}/chat`).set(fan?.auth ?? {}).send(body);
  it('each room hears only its own, each message once, and history has the same', async () => {
    const people = await crowd(12, 'Talker');
    const viewers = [...range(1, 6).map(() => ['demo', t.ws('matchId=demo')]), ...range(1, 6).map(() => ['feature', t.ws('matchId=feature')])];
    await until(() => viewers.every(([, c]) => c.all.length));
    const sent = await Promise.all(people.flatMap((p, i) => range(1, 5).map((n) => { const room = i % 2 ? 'demo' : 'feature'; return say(p, { text: `Message ${n} from ${i} in ${room}` }, room).then((r) => ({ room, status: r.status, m: r.body.message })); })));
    expect(sent.every((s) => s.status === 201)).toBe(true);
    const heard = (c) => c.all.filter((m) => m.type === 'chat').map((m) => m.message.id);
    await until(() => viewers.every(([, c]) => heard(c).length >= 30));
    for (const [room, c] of viewers) expect(heard(c).sort()).toEqual(sent.filter((s) => s.room === room).map((s) => s.m.id).sort());
    const history = (await t.api.get('/api/matches/demo/chat')).body.messages;
    expect(history.map((m) => m.id).sort()).toEqual(sent.filter((s) => s.room === 'demo').map((s) => s.m.id).sort());
    expect(Object.keys(history[0]).sort()).toEqual(['at', 'id', 'name', 'text', 'userId']); // no email
    viewers.forEach(([, c]) => c.close());
  });
  it('refuses what is not a message, and keeps marks as plain text', async () => {
    const fan = await t.fan();
    for (const bad of [{}, { text: '' }, { text: '   ' }, { text: 'x'.repeat(281) }, { text: { $ne: 1 } }, { text: ['a'] }, { text: 5 }]) expect((await say(fan, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await say(null, { text: 'hi' })).status).toBe(401);
    expect((await say(fan, { text: 'hi' }, 'nowhere')).status).toBe(404);
    const marks = '<img src=x onerror=alert(1)> **bold** 🏏 नमस्ते';
    expect((await say(fan, { text: marks })).body.message.text).toBe(marks); // the page shows text, never HTML
  });
  it('an abusive message uses up the allowance too, so the limit can’t be used to probe the filter', async () => {
    const fan = await t.fan();
    const r = await Promise.all(range(1, 8).map((i) => say(fan, { text: i % 2 ? 'you idiot' : 'well bowled' })));
    expect(r.filter((x) => x.status === 429)).toHaveLength(3);
    expect(r.filter((x) => x.status === 201).length + r.filter((x) => x.status === 422).length).toBe(5);
  });
});

describe('commentary', () => {
  const write = (call) => new CommentaryService({ ai: new AiProvider({}, { call }), bus: quiet, log });
  const lines = async () => Commentary.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
  const everyBallHasOne = async () => {
    const { seq } = await Match.findById('demo').lean();
    expect((await lines()).map((l) => l.seq)).toEqual(range(1, seq));
  };
  it('every ball gets one line, whoever writes it, and three writers never write two', async () => {
    const writers = range(1, 3).map(() => write(async () => 'not json'));
    for (;;) { const n = await Promise.all(writers.map((w) => w.run('demo', DEMO_TEAMS, { batch: 1 }))); if (!Math.max(...n)) break; }
    await everyBallHasOne();
  });
  it('a line sent back under the wrong ball, or for a ball never asked about, is not used', async () => {
    const balls = await t.bowl(6);
    const lost = balls.map((b) => ({ id: b.seq, text: `Gone! ${b.batter.name} is out.` }));
    await write(async () => JSON.stringify({ lines: [...lost.reverse(), { id: 999_999, text: 'A line for nobody.' }, { id: balls[0].seq, text: 'Twice.' }] })).run('demo', DEMO_TEAMS, { batch: 1 });
    await everyBallHasOne();
    const mine = (await lines()).slice(-6);
    for (const [i, b] of balls.entries()) if (!b.wicket) expect(mine[i].text).not.toMatch(/^Gone! .* is out\.$/);
  });
});

describe('wicket alerts', () => {
  const phone = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/phone-${n}`, keys: { p256dh: 'key', auth: 'secret' } });
  const ball = (over = {}) => ({ matchId: 'demo', wicket: null, score: { team: 'Jaipur Falcons', runs: 90, wickets: 3, overs: '10.2' }, ...over });
  const out = { wicket: { player: 'Kabir Rane', runs: 32, balls: 24, text: 'c Dagar b Bisht' } };
  it('reach everyone who asked, once, with the facts of the wicket, and nobody who left', async () => {
    const sent = [];
    const push = new PushService({ log, send: async (sub, payload, options) => { if (sub.endpoint.endsWith('3')) throw Object.assign(new Error('gone'), { statusCode: 410 }); if (sub.endpoint.endsWith('4')) throw new Error('its service is down'); sent.push([sub.endpoint, JSON.parse(payload), options]); } });
    await push.init();
    const fan = await t.fan();
    for (const n of [1, 2, 2, 3, 4]) await t.api.post('/api/matches/demo/push').set(fan.auth).send(phone(n)).expect(201); // 2 asked twice
    await t.api.post('/api/matches/feature/push').set(fan.auth).send(phone(5)).expect(201);
    await t.api.post('/api/matches/demo/push').set(fan.auth).send(phone(6)).expect(201);
    await t.api.delete('/api/matches/demo/push').set(fan.auth).send({ endpoint: phone(6).endpoint }).expect(200);
    await push.onBall(ball());
    expect(sent).toEqual([]);
    await push.onBall(ball(out));
    expect(sent.map(([to]) => to).sort()).toEqual([phone(1).endpoint, phone(2).endpoint]);
    expect(sent[0][1]).toEqual({ title: 'Wicket! Kabir Rane 32 (24)', body: 'c Dagar b Bisht. Jaipur Falcons 90/3 after 10.2 overs.', url: '/match/demo' });
    expect(await PushSubscription.countDocuments({ _id: phone(3).endpoint })).toBe(0); // that phone is gone, so it isn't tried again
    expect(await PushSubscription.countDocuments({ _id: phone(4).endpoint })).toBe(1); // that one may come back
    await push.onBall(ball(out));
    expect(sent).toHaveLength(2); // at most one a minute
  });
  it('stop by themselves after three hours', async () => {
    const send = vi.fn(async () => {});
    const push = new PushService({ log, send });
    await push.init();
    await PushSubscription.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    await push.onBall(ball(out));
    expect(send).not.toHaveBeenCalled();
  });
});
