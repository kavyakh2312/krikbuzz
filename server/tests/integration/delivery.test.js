import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Commentary, Match } from '../../src/database/models.js';
import { CommentaryService } from '../../src/modules/ai/commentary.js';
import { AiProvider } from '../../src/modules/ai/provider.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { MatchService } from '../../src/modules/matches/match.service.js';
import { Bus } from '../../src/realtime/bus.js';
import { connectRedis } from '../../src/realtime/redis.js';
import { boot, range, until } from '../helpers.js';
import { RedisStandIn } from '../redisStandIn.js';

/*
 * A ball reaches everybody within a second, whatever else is going on. The second includes
 * saving it, so these run after the other tests, not beside them (see vitest.config.js).
 */
const log = pino({ level: 'silent' });
const quiet = { publish() {} };

describe('one server', () => {
  let t;
  beforeAll(async () => { t = await boot(); });
  afterAll(() => t.close());
  const write = (call) => new CommentaryService({ ai: new AiProvider({}, { call }), bus: quiet, log });
  const lines = async () => Commentary.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();

  it('a slow AI holds up neither the balls nor their delivery, and a late answer replaces nothing', async () => {
    const c = t.ws('matchId=demo');
    await until(() => c.all.length);
    let answer;
    const slow = write(() => new Promise((r) => { answer = r; }));
    const balls = await t.bowl(6);
    const waiting = slow.run('demo', DEMO_TEAMS, { batch: 1 });
    await until(() => answer);
    const more = await t.bowl(6);
    await until(() => c.balls.length === 12, 1000);
    expect(Math.max(...c.balls.map((b) => b.receivedAt - b.ts))).toBeLessThan(1000);
    await write(async () => 'not json').run('demo', DEMO_TEAMS, { batch: 1 }); // another server got there first
    const before = await lines();
    answer(JSON.stringify({ lines: balls.map((b) => ({ id: b.seq, text: `${b.batter.name} faces ${b.bowler.name}.` })) }));
    await waiting;
    expect(await lines()).toEqual(before);
    expect(before.at(-1).seq).toBe(more.at(-1).seq);
    c.close();
  });

  it('forty people signing up at the same moment don’t hold up a ball', async () => {
    const viewers = range(1, 20).map(() => t.ws('matchId=demo'));
    await until(() => viewers.every((v) => v.all.length));
    let done = false;
    const signups = Promise.all(range(1, 40).map((i) => t.api.post('/api/auth/signup').send({ email: `flood${i}@test.example`, password: 'secret123', name: `Flood ${i}` }))).then((r) => { done = true; return r; });
    let balls = 0;
    while (!done) { await t.bowl(1); balls += 1; await new Promise((r) => { setTimeout(r, 40); }); }
    expect((await signups).every((r) => r.status === 201)).toBe(true);
    const { seq } = await Match.findById('demo').lean();
    await until(() => viewers.every((v) => v.seqs.at(-1) === seq));
    expect(balls).toBeGreaterThan(3);
    expect(Math.max(...viewers.flatMap((v) => v.balls.map((b) => b.receivedAt - b.ts)))).toBeLessThan(1000); // the most a ball may take
    viewers.forEach((v) => v.close());
  });
});

describe('two servers, while Redis is gone', () => {
  let redis;
  let app;
  let link;
  let other;
  beforeAll(async () => {
    redis = await new RedisStandIn().start();
    app = await boot({ redis: connectRedis(redis.url, log) });
    link = connectRedis(redis.url, log);
    const bus = new Bus({ ...link, log });
    await bus.start();
    other = new MatchService({ bus, log });
  });
  afterAll(async () => {
    await app.close();
    link.pub.disconnect();
    link.sub.disconnect();
    await redis.stop();
  });

  it('balls bowled by the other server still arrive within a second, once each and in order', async () => {
    const viewer = app.ws('matchId=demo');
    await until(() => viewer.all.some((m) => m.type === 'welcome'));
    const from = viewer.all[0].lastSeq;
    await redis.stop();
    for (let i = 0; i < 6; i += 1) { await other.bowl('demo'); await new Promise((r) => { setTimeout(r, 40); }); }
    await until(() => viewer.balls.length === 6, 3000);
    expect(viewer.seqs).toEqual(range(from + 1, from + 6));
    expect(Math.max(...viewer.balls.map((b) => b.receivedAt - b.ts))).toBeLessThan(1000);
    viewer.close();
  });
});
