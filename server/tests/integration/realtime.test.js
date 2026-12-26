import RedisMock from 'ioredis-mock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pino from 'pino';
import { Ball, Match } from '../../src/database/models.js';
import { ReplayCache } from '../../src/modules/matches/ballLog.js';
import { MatchService } from '../../src/modules/matches/match.service.js';
import { Bus } from '../../src/realtime/bus.js';
import { Hub } from '../../src/realtime/hub.js';
import { boot, connect, range, until } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); await t.bowl(20); });
afterAll(() => t.close());
const seqNow = async () => (await Match.findById('demo').lean()).seq;

it('replays missed balls in order, then continues live', async () => {
  const c = t.ws('matchId=demo&since=12');
  await until(() => c.balls.length === 8);
  await t.bowl(3);
  await until(() => c.balls.length === 11);
  expect(c.seqs).toEqual(range(13, 23));
  c.close();
});

it('without since, starts at the next live ball', async () => {
  const c = t.ws('matchId=demo');
  await until(() => c.all.some((m) => m.type === 'welcome'));
  const [b] = await t.bowl(1);
  await until(() => c.balls.length);
  expect(c.seqs).toEqual([b.seq]);
  c.close();
});

it('clients joining at random moments during rapid commits never miss, repeat or reorder a ball', async () => {
  const from = await seqNow();
  const clients = [];
  let done = false;
  const joining = (async () => {
    while (!done) {
      clients.push(t.ws(`matchId=demo&since=${Math.max(1, from - Math.floor(Math.random() * 20))}`));
      await new Promise((r) => { setTimeout(r, Math.random() * 12); });
    }
  })();
  await t.bowl(80);
  done = true;
  await joining;
  const last = await seqNow();
  await until(() => clients.every((c) => c.seqs.at(-1) === last));
  expect(clients.length).toBeGreaterThan(20);
  for (const c of clients) expect(c.seqs).toEqual(range(c.seqs[0], last));
  clients.forEach((c) => c.close());
});

it('50 clients get every ball within a second', async () => {
  const clients = range(1, 50).map(() => t.ws('matchId=demo'));
  await until(() => clients.every((c) => c.all.some((m) => m.type === 'welcome')));
  const balls = await t.bowl(20);
  await until(() => clients.every((c) => c.balls.length === 20));
  const lag = clients.flatMap((c) => c.balls.map((b) => b.receivedAt - b.ts));
  expect(Math.max(...lag)).toBeLessThan(1000);
  for (const c of clients) expect(c.seqs).toEqual(balls.map((b) => b.seq));
  clients.forEach((c) => c.close());
});

it('concurrent writers never collide on a seq', async () => {
  const from = await seqNow();
  const rivals = range(1, 4).map(() => new MatchService({ bus: t.bus })); // separate queues, like separate processes
  const results = await Promise.allSettled(rivals.flatMap((r) => range(1, 5).map(() => r.bowl('demo'))));
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value.seq).sort((a, b) => a - b);
  const last = await seqNow();
  expect(ok).toEqual(range(from + 1, last));
  expect(await Ball.countDocuments({ matchId: 'demo' })).toBe(last);
});

it('recovers a ball that was committed but never published', async () => {
  const c = t.ws('matchId=demo');
  await until(() => c.all.some((m) => m.type === 'welcome'));
  const silent = new MatchService({ bus: { publish() {} } });
  const lost = await silent.bowl('demo');
  const next = await t.matches.bowl('demo');
  await until(() => c.balls.length === 2, 2000);
  expect(c.seqs).toEqual([lost.seq, next.seq]);
  const alone = await silent.bowl('demo'); // nothing follows it, so only the poll can find it
  await until(() => c.balls.length === 3, 1500);
  expect(c.seqs.at(-1)).toBe(alone.seq);
  c.close();
});

it('a fan moving to an instance that is a few balls behind is never sent a ball twice', async () => {
  const warm = t.ws('matchId=demo');
  await until(() => warm.all.some((m) => m.type === 'welcome'));
  const elsewhere = new MatchService({ bus: { publish() {} } }); // another instance, without Redis
  for (let round = 0; round < 5; round += 1) {
    let last;
    for (let i = 0; i < 4; i += 1) last = await elsewhere.bowl('demo');
    const c = t.ws(`matchId=demo&since=${last.seq}`);
    await until(() => c.all.some((m) => m.type === 'welcome'));
    const next = await elsewhere.bowl('demo');
    await until(() => c.seqs.includes(next.seq));
    expect(c.seqs).toEqual([next.seq]);
    c.close();
  }
  await until(() => warm.seqs.length === 25);
  expect(warm.seqs).toEqual(range(warm.seqs[0], warm.seqs[0] + 24));
  warm.close();
});

it('the unique index refuses a duplicate seq', async () => {
  const d = await Ball.findOne().lean();
  delete d._id;
  await expect(Ball.create(d)).rejects.toMatchObject({ code: 11000 });
});

it('a viewer who stops reading is let go, holds nobody up, and gets everything on returning', async () => {
  const from = await seqNow();
  const [slow, ...others] = range(1, 6).map(() => t.ws('matchId=demo'));
  await until(() => [slow, ...others].every((c) => c.all.some((m) => m.type === 'welcome')));
  slow.ws._socket.pause();
  const peak = [];
  // Far more than the network itself will hold: the rest can only wait in the server's memory.
  const flood = (i) => t.bus.publish({ type: 'chat', matchId: 'demo', message: { id: `flood-${i}`, text: 'x'.repeat(200_000) } });
  for (let i = 0; i < 60; i += 1) {
    flood(i);
    peak.push(Math.max(0, ...[...t.hub.wss.clients].map((ws) => ws.bufferedAmount)));
    await new Promise((r) => { setImmediate(r); });
    if (i % 10 === 0) await t.bowl(1);
  }
  await until(() => t.hub.viewers('demo') === 5);
  expect(Math.max(...peak)).toBeLessThan(1_000_000 + 2 * 200_100); // the limit, plus the messages of one turn
  const end = await seqNow();
  await until(() => others.every((c) => c.seqs.at(-1) === end));
  others.forEach((c) => expect(c.seqs).toEqual(range(from + 1, end)));
  const lag = others.flatMap((c) => c.balls.map((b) => b.receivedAt - b.ts));
  expect(Math.max(...lag)).toBeLessThan(1000);
  slow.close();
  const back = t.ws(`matchId=demo&since=${from}`);
  await until(() => back.seqs.at(-1) === end);
  expect(back.seqs).toEqual(range(from + 1, end));
  [back, ...others].forEach((c) => c.close());
});

describe('protocol edges', () => {
  it('closes unknown matches and other paths', async () => {
    expect(await t.ws('matchId=ghost').closed).toBe(4404);
    await expect(connect(`ws://127.0.0.1:${t.port}/other`).opened).rejects.toThrow();
  });
  it('a since ahead of the match waits for live balls', async () => {
    const c = t.ws('matchId=demo&since=999999');
    await until(() => c.all.some((m) => m.type === 'welcome'));
    const [b] = await t.bowl(1);
    await until(() => c.balls.length);
    expect(c.seqs).toEqual([b.seq]);
    c.close();
  });
  it('since=0 is every ball ever, across loops, over REST and WebSocket', async () => {
    let b;
    do [b] = await t.bowl(1); while (b.loop === 1);
    await t.bowl(5);
    const last = b.seq + 5;
    const get = async (path) => (await t.api.get(`/api/matches/demo/${path}`)).body.balls.map((x) => x.seq);
    expect(await get('balls?since=0')).toEqual(range(1, last));
    expect(await get('balls')).toEqual(range(1, last));
    expect(await get('balls?since=1')).toEqual(range(2, last));
    const c = t.ws('matchId=demo&since=0');
    await until(() => c.seqs.at(-1) === last);
    expect(c.seqs).toEqual(range(1, last));
    c.close();
    // Any starting point inside, at or past a shared page is still exact.
    while ((await seqNow()) < 700) await t.bowl(1);
    const end = await seqNow();
    for (const since of [0, 1, 499, 500, 501, end - 1]) expect(await get(`balls?since=${since}`)).toEqual(range(since + 1, end));
    const late = t.ws('matchId=demo&since=3');
    await until(() => late.seqs.at(-1) === end);
    expect(late.seqs).toEqual(range(4, end));
    late.close();
    // Our own screens use the bounded feed instead.
    const { loop } = (await t.api.get('/api/matches/demo')).body.match;
    const current = (await t.api.get('/api/matches/demo/feed?scope=loop')).body.balls;
    expect(current.every((x) => x.loop === loop)).toBe(true);
    expect(current.at(-1).seq).toBe(end);
    expect(await get('feed')).toEqual(range(end - 119, end));
  }, 40_000);
});

it('two hubs share one match over Redis pub/sub', async () => {
  const log = pino({ level: 'silent' });
  const buses = [1, 2].map(() => new Bus({ pub: new RedisMock(), sub: new RedisMock(), log }));
  await Promise.all(buses.map((b) => b.start()));
  // pollMs is huge, so a ball can only cross through Redis.
  const other = new Hub({ bus: buses[1], log, replay: new ReplayCache(), pollMs: 1e6 });
  const http = await import('node:http');
  const server = http.createServer();
  other.attach(server);
  await new Promise((r) => { server.listen(0, r); });
  const c = connect(`ws://127.0.0.1:${server.address().port}/ws?matchId=demo`);
  await until(() => c.all.some((m) => m.type === 'welcome'));
  const first = new MatchService({ bus: buses[0], log });
  const sent = [await first.bowl('demo'), await first.bowl('demo')];
  await until(() => c.balls.length === 2, 2000);
  expect(c.seqs).toEqual(sent.map((b) => b.seq));
  c.close();
  other.close();
  server.close();
});
