// node tests/load/failover.js [instances] [kills]   (after npm run build)
// Runs real server processes on a throwaway database and force-kills the one
// that is bowling, at random moments. Fans reconnect with their last seq, to
// another instance if there is one. Checks every ball, and the gap between balls.
import { spawn } from 'node:child_process';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { startTestMongo } from '../../src/database/devMongo.js';

const [instances = 2, kills = 8] = process.argv.slice(2).map(Number);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (f) => { for (;;) { const v = await f(); if (v) return v; await wait(20); } };
const BASE_PORT = 4100 + instances * 10;

const mongo = await startTestMongo();
const uri = mongo.getUri().replace('/?', '/failover?');
await mongoose.connect(uri);
const { db } = mongoose.connection;
const match = () => db.collection('matches').findOne({ _id: 'demo' }, { projection: { seq: 1, bowler: 1 } });

const servers = [];
const boots = [];
let quits = 0; // times a new server gave up by itself
let stopping = false;
async function boot(i) {
  const t = Date.now();
  const env = { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), PORT: String(BASE_PORT + i), MONGODB_URI: uri, LOG_LEVEL: 'error', AI_PROVIDER: 'none', ADMIN_EMAIL: 'admin@test.example', ADMIN_PASSWORD: 'admin-test-pass' };
  // Like a supervisor, start it again if it quits by itself: a busy machine can be slow to free the killed one's port.
  const start = () => {
    const child = spawn(process.execPath, ['dist/server.js'], { env, stdio: ['ignore', 'inherit', 'ignore'] });
    servers[i] = child;
    child.on('exit', (code) => { if (code && servers[i] === child && !stopping) { quits += 1; setTimeout(start, 250); } });
  };
  start();
  await until(() => fetch(`http://127.0.0.1:${BASE_PORT + i}/api/health`).then((r) => r.ok, () => false));
  boots.push(Date.now() - t);
}

const fans = [];
const reconnectMs = []; // from losing the connection to having a new one
const noticeMs = []; // from the kill to the fan's socket closing
let killedAt = 0;
function open(fan) {
  // Fans who have seen nothing ask for everything; the rest resume.
  const ws = new WebSocket(`ws://127.0.0.1:${BASE_PORT + fan.home}/ws?matchId=demo&since=${fan.last}`);
  fan.ws = ws;
  ws.on('open', () => { if (fan.closedAt) reconnectMs.push(Date.now() - fan.closedAt); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'ball') return;
    if (m.seq !== fan.last + 1) fan.bad.push([fan.last, m.seq]);
    fan.last = m.seq;
    fan.arrivals.push({ at: Date.now(), seq: m.seq, late: Date.now() - m.ts, moved: fan.reconnects });
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    if (stopping) return;
    fan.reconnects += 1;
    fan.closedAt = Date.now();
    if (killedAt) noticeMs.push(fan.closedAt - killedAt);
    fan.home = (fan.home + 1) % instances;
    setTimeout(() => open(fan), 100);
  });
}

await Promise.all(Array.from({ length: instances }, (_, i) => boot(i)));
const join = (i, since) => { const fan = { home: i % instances, last: since, bad: [], arrivals: [], reconnects: 0 }; fans.push(fan); open(fan); };
for (let i = 0; i < 20; i += 1) join(i, 0);
await until(async () => (await match()).seq >= 3);

// Handoff under fire: every instance bowls bursts at once, competing for each
// seq, while fans join at random moments from random points in the history.
const post = (i, path, body, token) => fetch(`http://127.0.0.1:${BASE_PORT + i}/api${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body),
}).then(async (res) => { if (!res.ok) throw new Error(`${path} ${res.status}`); return res.json(); });
const { token } = await post(0, '/auth/login', { email: 'admin@test.example', password: 'admin-test-pass' });
let bursting = true;
const bursts = servers.map(async (_, i) => {
  const mine = [];
  for (let n = 0; n < 12; n += 1) mine.push(...(await post(i, '/matches/demo/simulate', { balls: 30 }, token)).balls.map((b) => b.seq));
  return mine;
});
const joining = (async () => { for (let i = 0; bursting && i < 100; i += 1) { join(i, Math.floor(Math.random() * (await match()).seq)); await wait(60); } })();
const claimed = (await Promise.all(bursts)).flat();
bursting = false;
await joining;
const burst = { balls: claimed.length, bowledTwice: claimed.length - new Set(claimed).size, fansJoined: fans.length - 20 };
await wait(3000); // back to the normal beat before timing anything
fans.forEach((f) => { f.arrivals = []; });
const timedFrom = (await match()).seq;

// Is a long gap the server's doing, or did the whole machine stand still? Next to it, time a trivial write and a timer.
const probes = [];
(async () => {
  while (!stopping) {
    const at = Date.now();
    await db.collection('probe').updateOne({ _id: 1 }, { $set: { at } }, { upsert: true });
    const written = Date.now();
    await wait(50);
    probes.push({ at, end: Date.now(), writeMs: written - at, timerLateMs: Date.now() - written - 50 });
  }
})();
const worstProbe = (from, to) => { const p = probes.filter((x) => x.end >= from && x.at <= to); return { trivialWriteMs: Math.max(0, ...p.map((x) => x.writeMs)), timerLateMs: Math.max(0, ...p.map((x) => x.timerLateMs)) }; };

const recovery = [];
for (let k = 0; k < kills; k += 1) {
  await wait(3000 + Math.random() * 2500);
  const before = await match();
  const pid = Number(before.bowler?.split(':')[1]);
  const i = servers.findIndex((s) => s.pid === pid);
  if (i < 0) { console.log('no live bowler to kill', before); continue; }
  servers[i].kill('SIGKILL');
  killedAt = Date.now();
  const t = killedAt;
  const restarted = boot(i); // at once, as a supervisor would
  await until(async () => (await match()).seq > before.seq + 1 || ((await match()).seq > before.seq && (await match()).bowler !== before.bowler));
  recovery.push(Date.now() - t);
  await restarted;
}
await wait(3000);
stopping = true;

const end = (await match()).seq;
await until(() => fans.every((f) => f.last >= end));
const balls = await db.collection('balls').find({ matchId: 'demo' }).sort({ seq: 1 }).toArray();
const timed = balls.slice(timedFrom);
const gaps = timed.slice(1).map((b, n) => b.ts - timed[n].ts);
const seen = fans.flatMap((f) => f.arrivals.slice(1).map((a, n) => ({ ms: a.at - f.arrivals[n].at, seq: a.seq, lateBy: [f.arrivals[n].late, a.late], moved: a.moved !== f.arrivals[n].moved })))
  .sort((a, b) => b.ms - a.ms);
const stayed = seen.filter((g) => !g.moved);
const report = {
  instances, burst, kills: recovery.length, quitsByThemselves: quits, balls: balls.length,
  logContiguous: balls.every((b, n) => b.seq === n + 1),
  fansWithMissingRepeatedOrReorderedBalls: fans.filter((f) => f.bad.length || f.last < end).length,
  slowestMs: { toNoticeTheKill: Math.max(...noticeMs), toReconnect: Math.max(...reconnectMs) },
  badJumps: fans.flatMap((f) => f.bad).slice(0, 6),
  reconnects: fans.reduce((n, f) => n + f.reconnects, 0),
  killToNextBallMs: recovery, longestGapBetweenBallsMs: Math.max(...gaps), gapsOver3s: gaps.filter((g) => g > 3000).length,
  machine: { wholeRun: worstProbe(0, Infinity), duringLongGaps: timed.slice(1).flatMap((b, n) => (gaps[n] > 3000 ? [{ gapMs: gaps[n], ...worstProbe(+timed[n].ts, +b.ts + 1000) }] : [])) },
  longestGapFanSawMs: { stayedConnected: stayed[0].ms, serverKilled: seen.find((g) => g.moved)?.ms ?? null }, worst: [seen[0], stayed[0]], bootMs: { min: Math.min(...boots), max: Math.max(...boots) },
};
console.log(JSON.stringify(report));
const ok = !burst.bowledTwice && report.logContiguous && !report.fansWithMissingRepeatedOrReorderedBalls && recovery.length === kills && (instances === 1 || !report.gapsOver3s);
console.log(ok ? 'PASS' : 'FAIL');
servers.forEach((s) => s.kill('SIGKILL'));
fans.forEach((f) => f.ws.terminate());
await mongoose.disconnect();
await mongo.stop();
process.exit(ok ? 0 : 1);
