// node tests/load/replay.js [fans] [balls]
// Worst case for since=0: many fans fetch the whole history at once while
// others watch live. Uses its own throwaway database. Default: one day of balls.
import { execFile } from 'node:child_process';
import mongoose from 'mongoose';
import pino from 'pino';
import WebSocket from 'ws';
import { loadEnv } from '../../src/config/env.js';
import { startTestMongo } from '../../src/database/devMongo.js';
import { applyDelivery, createMatchState } from '../../src/modules/cricket/engine.js';
import { generateDelivery } from '../../src/modules/cricket/generator.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { startRuntime } from '../../src/runtime.js';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function fans(url, count, target) {
  const started = Date.now();
  const times = [];
  let bad = 0;
  let bytes = 0;
  const done = () => { console.log(JSON.stringify({ finished: times.length, slowestMs: times.at(-1) ?? null, bad, bytes })); process.exit(); };
  setTimeout(done, 300_000); // a busy laptop can need minutes; whoever isn't done by then counts as unfinished
  for (let i = 0; i < count; i += 1) {
    let last = 0;
    new WebSocket(`${url}&since=0`).on('message', (raw) => {
      bytes += raw.length;
      const m = raw.toString('latin1', 0, 80).match(/"type":"ball".*?"seq":(\d+)/);
      if (!m) return;
      if (Number(m[1]) !== last + 1) bad += 1;
      last = Number(m[1]);
      if (last === target && times.push(Date.now() - started) === count) done();
    });
  }
}

async function main(count, total) {
  const mongo = await startTestMongo();
  await mongoose.connect(mongo.getUri(), { dbName: 'replay' });
  const { db } = mongoose.connection;
  let state = createMatchState(DEMO_TEAMS);
  let docs = [];
  for (let seq = 1; seq <= total; seq += 1) {
    if (state.complete) state = createMatchState(DEMO_TEAMS, { loop: state.loop + 1 });
    const { state: next, ball } = applyDelivery(state, generateDelivery(state));
    state = next;
    docs.push({ matchId: 'demo', seq, loop: ball.loop, innings: ball.innings, over: ball.over, ts: Date.now(), data: ball });
    if (docs.length === 4000 || seq === total) {
      await db.collection('balls').insertMany(docs);
      await db.collection('commentaries').insertMany(docs.map((d) => ({ matchId: 'demo', seq: d.seq, text: 'Dot ball. A stand-in line of typical length for this test.', source: 'auto' })));
      docs = [];
    }
  }
  await db.collection('matches').insertOne({ _id: 'demo', title: 'Replay test', seq: total, state });
  await mongoose.disconnect();

  const env = loadEnv({ NODE_ENV: 'test', PORT: '0', MONGODB_URI: mongo.getUri(), BALL_INTERVAL_MS: '1000' });
  const rt = await startRuntime({ env, log: pino({ level: 'error' }), dbName: 'replay' });
  const url = `ws://127.0.0.1:${rt.port}/ws?matchId=demo`;
  let lag = [];
  for (let i = 0; i < 10; i += 1) new WebSocket(url).on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'ball') lag.push(Date.now() - m.ts); });
  const report = () => { lag.sort((a, b) => a - b); const r = { p50: lag[lag.length >> 1], max: lag.at(-1) }; lag = []; return r; };
  await wait(3000);
  lag = [];
  await wait(8000);
  const calm = report();

  const half = Math.ceil(count / 2); // two client processes, so the clients aren't the bottleneck
  const out = await Promise.all([half, count - half].map((n) => new Promise((resolve) => {
    execFile(process.execPath, [import.meta.filename, 'fans', url, n, total], (err, stdout) => resolve(JSON.parse(stdout)));
  })));
  const sum = (k) => out.reduce((n, o) => n + o[k], 0);
  const finished = sum('finished');
  const ok = finished === count && !sum('bad');
  console.log({
    history: total, fans: count, finished, slowestReplayMs: finished === count ? Math.max(...out.map((o) => o.slowestMs)) : 'not everyone finished', outOfOrder: sum('bad'),
    megabytesSent: Math.round(sum('bytes') / 1e6), liveLagMs: { calm, duringReplay: report() },
  });
  console.log(ok ? 'PASS' : 'FAIL');
  await rt.close();
  await mongo.stop();
  process.exit(ok ? 0 : 1);
}

const [first, ...rest] = process.argv.slice(2);
if (first === 'fans') fans(rest[0], Number(rest[1]), Number(rest[2]));
else main(Number(first ?? 50), Number(rest[0] ?? 38_400));
