// node tests/load/cluster.js [--redis=redis://host:port] [--clients=50]   (after npm run build)
// Two real server processes sharing one throwaway MongoDB and one Redis, with half the viewers on each.
// Without --redis it uses a stand-in that speaks Redis's protocol (tests/redisStandIn.js), which is NOT a real
// Redis. The parts that cut Redis off need the stand-in, so with --redis they are reported as not run.
import { randomUUID } from 'node:crypto';
import { RedisStandIn } from '../redisStandIn.js';
import { ADMIN, call, clean, Fan, login, signup, spread, startCluster, tally, until, wait } from './lib.js';

const flags = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const COUNT = Number(flags.clients ?? 50);
const LIMIT = 1000;
const standIn = flags.redis ? null : await new RedisStandIn().start();
const REDIS_URL = flags.redis ?? standIn.url;
const c = await startCluster({ ports: [4220, 4221], env: { REDIS_URL } });
await Promise.all([c.boot(0), c.boot(1)]);
const A = c.base(0);
const B = c.base(1);
const admin = await login(A, ADMIN);
const results = {};
const report = (name, ok, data) => { results[name] = ok; console.log(`\n${ok ? 'PASS' : 'FAIL'}  ${name}\n${JSON.stringify(data, null, 1).replace(/\n\s+/g, ' ')}`); };
const crowd = async (n, options) => { const fans = Array.from({ length: n }, (_, i) => new Fan(i % 2 ? B : A, options)); await Promise.all(fans.map((f) => f.open())); await until(() => fans.every((f) => f.opened), 30_000, 'everyone to be welcomed'); return fans; };
const settle = async (fans, id) => { const end = await c.seq(id); await until(() => fans.every((f) => f.last >= end), 30_000, 'everyone to catch up'); return end; };
const on = (fans, base) => fans.filter((f) => f.base === base);
const texts = (f) => f.other.filter((m) => m.type === 'chat').map((m) => m.message.text);
const bowlers = async () => (await Promise.all([A, B].map((b) => call(b, 'GET', '/admin/status', { token: admin })))).map((r) => r.body.simulator);
const drop = (fans) => fans.forEach((f) => f.drop());

try {
  const people = await Promise.all(Array.from({ length: 6 }, (_, i) => signup(i % 2 ? A : B, i)));
  const say = (base, who, text) => call(base, 'POST', '/matches/demo/chat', { token: who.token, body: { text } });

  { // 1. Balls bowled through one server, both matches at once
    const fans = await crowd(COUNT);
    const others = await crowd(10, { matchId: 'feature' });
    const from = await c.seq();
    for (let i = 0; i < 12; i += 1) { await call(i % 2 ? A : B, 'POST', '/matches/demo/simulate', { token: admin, body: { balls: 5 } }); await wait(250); }
    await wait(15_000); // and the ordinary beat, from whichever server is bowling
    const said = Date.now();
    const sent = await Promise.all([say(A, people[0], 'said on A'), say(B, people[1], 'said on B')]);
    const end = await settle(fans);
    const endFeature = await settle(others, 'feature');
    await until(() => fans.every((f) => texts(f).length === 2), 5000, 'both messages to reach everyone').catch(() => {});
    const t = tally(fans, end);
    const u = tally(others, endFeature);
    const strays = [...fans, ...others].reduce((n, f) => n + f.other.filter((m) => m.matchId !== f.matchId).length, 0);
    const late = Object.fromEntries([['A', A], ['B', B]].map(([k, b]) => [k, spread(on(fans, b).flatMap((f) => f.late))]));
    report('two servers, one Redis', clean(t) && clean(u) && !strays && sent.every((r) => r.status === 201) && fans.every((f) => texts(f).length === 2) && Math.max(late.A.max, late.B.max) < LIMIT, {
      balls: end - from, ...t, ballToViewerMs: late, otherMatch: u, messagesInTheWrongRoom: strays,
      chatToOtherServerMs: spread(fans.flatMap((f) => f.other.filter((m) => m.type === 'chat').map((m) => m.at - said))),
    });
    drop([...fans, ...others]);
  }

  { // 2. One person, both servers, one allowance
    const tries = await Promise.all(Array.from({ length: 20 }, (_, i) => say(i % 2 ? A : B, people[2], `Quick ${i}`)));
    const ok = tries.filter((r) => r.status === 201).length;
    report('5 messages in 10 seconds, however many servers', ok === 5 && tries.every((r) => [201, 429].includes(r.status)), { sent: 20, accepted: ok });
  }

  if (standIn) { // 3. Redis is lost while balls are being bowled, then comes back
    const fans = await crowd(COUNT);
    const from = await c.seq();
    await standIn.stop();
    const began = Date.now();
    const during = [];
    for (let i = 0; i < 6; i += 1) {
      const t = Date.now();
      const r = await Promise.all([say(A, people[3], `A in the dark ${i}`), say(B, people[4], `B in the dark ${i}`), call(i % 2 ? A : B, 'POST', '/auth/login', { body: ADMIN }), call(i % 2 ? B : A, 'POST', '/matches/demo/simulate', { token: admin, body: { balls: 3 } })]);
      during.push(...r.map((x) => ({ status: x.status, ms: Date.now() - t })));
      await wait(2100);
    }
    const mid = await settle(fans);
    const lateDark = spread(fans.flatMap((f) => f.late));
    const darkMs = Date.now() - began;
    await standIn.start();
    await until(() => standIn.listeners('kb:events') === 2 && standIn.listeners('kb:community') === 2, 30_000, 'both servers to find Redis again');
    const back = Date.now();
    await until(() => fans.every((f) => texts(f).filter((x) => x.includes('dark')).length === 12), 10_000, 'chat from the outage to arrive').catch(() => {});
    const madeUpMs = Date.now() - back;
    await say(A, people[5], 'and we are back');
    await until(() => fans.every((f) => texts(f).includes('and we are back')), 5000, 'chat to cross again').catch(() => {});
    await wait(1500);
    const end = await settle(fans);
    const t = tally(fans, end);
    const failed = during.filter((r) => r.status >= 400).length;
    const chat = { sentWhileAway: 12, everyoneHasAll: fans.every((f) => new Set(texts(f).filter((x) => x.includes('dark'))).size === 12), repeated: fans.reduce((n, f) => n + texts(f).length - new Set(texts(f)).size, 0) };
    report('Redis away for a while, then back', clean(t) && !t.unexpectedDisconnects && !failed && lateDark.max < LIMIT && chat.everyoneHasAll && !chat.repeated && fans.every((f) => texts(f).includes('and we are back')), {
      awayMs: darkMs, ballsWhileAway: mid - from, ballToViewerWhileAwayMs: lateDark, ...t, requestsWhileAway: during.length, requestsFailed: failed, slowestRequestMs: Math.max(...during.map((r) => r.ms)), chat, chatMadeUpAfterMs: madeUpMs,
    });
    drop(fans);
  } else console.log('\nNOT RUN  Redis away for a while: needs the stand-in');

  { // 4. The server that is bowling is killed, then comes back
    const fans = await crowd(COUNT);
    const from = await c.seq();
    const lead = (await bowlers()).findIndex((s) => s?.leading ?? s?.leader ?? s?.role === 'leader');
    const victim = Math.max(0, lead);
    const gone = on(fans, c.base(victim));
    gone.forEach((f) => { f.leaving = true; f.base = c.base(1 - victim); });
    await c.kill(victim);
    await Promise.all(gone.map(async (f) => { await wait(Math.random() * 500); await f.open(); }));
    await wait(8000);
    await c.boot(victim);
    if (standIn) await until(() => standIn.listeners('kb:events') === 2, 10_000, 'the new process to listen, and the old one to be gone');
    await wait(4000);
    const end = await settle(fans);
    const t = tally(fans, end);
    const ts = (await c.db.collection('balls').find({ matchId: 'demo', seq: { $gt: from } }).sort({ seq: 1 }).toArray()).map((b) => +new Date(b.ts));
    const gap = Math.max(...ts.slice(1).map((x, i) => x - ts[i]));
    report('the bowling server is killed', clean(t) && !t.unexpectedDisconnects && gap <= 3000, { killed: victim ? 'B' : 'A', balls: end - from, viewersMoved: gone.length, ...t, longestGapBetweenBallsMs: gap, listenersAfterwards: standIn?.listeners('kb:events') });
    drop(fans);
  }

  { // 5. A friendly match: scored through one server, watched on the other
    const owner = people[0];
    const go = (base, method, path, body) => call(base, method, `/community${path}`, { token: owner.token, body });
    const squad = (id) => [1, 2, 3].map((i) => ({ id: `${id}${i}`, name: `${id === 'a' ? 'Asha' : 'Bilal'} ${i}` }));
    const { id } = (await go(A, 'POST', '/matches', { name: 'Two servers', visibility: 'public', overs: 5, you: { plays: false }, toss: { winner: 'a', chose: 'bat' }, teams: [{ name: 'Kings', players: squad('a') }, { name: 'Park', players: squad('b') }] })).body.match;
    await go(A, 'POST', `/matches/${id}/publish`, {});
    const { WebSocket } = await import('ws');
    const watchers = await Promise.all(Array.from({ length: 20 }, () => new Promise((resolve) => {
      const w = { got: [], ws: new WebSocket(`${B.replace('http', 'ws')}/ws/community`) };
      w.ws.on('open', () => w.ws.send(JSON.stringify({ type: 'watch', matchId: id, since: 0 })));
      w.ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'hello') resolve(w); if (m.type === 'event') w.got.push({ seq: m.event.seq, at: Date.now() }); });
    })));
    const sentAt = {};
    for (let base = 0; base < 13; base += 1) {
      const event = base ? { type: 'ball', kind: 'wide', striker: 'a1', other: 'a2', bowler: 'b1' } : { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' };
      sentAt[base + 1] = Date.now();
      await go(A, 'POST', `/matches/${id}/events`, { base, events: [{ id: randomUUID(), event }] });
    }
    await until(() => watchers.every((w) => w.got.length >= 13), 10_000, 'every event').catch(() => {});
    const exact = watchers.every((w) => w.got.map((g) => g.seq).join() === Array.from({ length: 13 }, (_, i) => i + 1).join());
    const late = spread(watchers.flatMap((w) => w.got.map((g) => g.at - sentAt[g.seq])));
    report('a friendly match across two servers', exact && late.max < LIMIT, { events: 13, viewers: 20, everyoneGotEachOnceInOrder: exact, tapToViewerMs: late });
    watchers.forEach((w) => w.ws.terminate());
  }

  { // 6. The work split: one process only bowls and does the jobs, the other only serves people
    await Promise.all([c.kill(0), c.kill(1)]);
    const from = await c.seq();
    await c.boot(0, { ROLE: 'web' });
    await wait(5000);
    const alone = (await c.seq()) - from; // a web process never bowls
    const fans = Array.from({ length: COUNT }, () => new Fan(A));
    await Promise.all(fans.map((f) => f.open()));
    await c.spawn(1, { ROLE: 'worker' });
    await until(async () => (await c.seq()) > from, 20_000, 'the worker to bowl');
    const upcoming = (await call(A, 'GET', '/matches/demo')).body.match.nextPrediction;
    if (upcoming) await call(A, 'POST', '/matches/demo/predictions', { token: people[2].token, body: { ...upcoming, bucket: '6-10' } });
    await call(A, 'POST', '/matches/demo/simulate', { token: admin, body: { balls: 14 } }); // enough to finish that over
    await wait(12_000);
    const t = tally(fans, await settle(fans));
    const late = spread(fans.flatMap((f) => f.late));
    const paid = (await call(A, 'GET', '/matches/demo/predictions/me', { token: people[2].token })).body.predictions[0]?.status;
    const reached = await fetch(`${B}/api/health`).then(() => true, () => false); // a worker answers nobody
    report('one process bowls, another serves', clean(t) && !t.unexpectedDisconnects && !alone && late.max < LIMIT && paid === 'scored' && !reached, { ...t, ballsByWebProcessAlone: alone, ballToViewerMs: late, predictionPaid: paid, workerAnswersRequests: reached });
    drop(fans);
  }
} finally { await c.stop(); await standIn?.stop(); }
const failed = Object.entries(results).filter(([, ok]) => !ok).map(([n]) => n);
console.log(`\nRedis: ${standIn ? 'a STAND-IN that speaks its protocol, not a real Redis' : 'the one at --redis'}`);
console.log(failed.length ? `FAILED: ${failed.join(', ')}` : `All ${Object.keys(results).length} passed`);
process.exit(failed.length ? 1 : 0);
