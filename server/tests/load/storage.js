// node tests/load/storage.js [days]
// Does the clean-up keep the database small? Writes days of balls of both matches, at their
// real pace and size but with made-up times, to a throwaway database, and runs the real
// clean-up every 10 minutes of that time. Takes about a minute for the default 5 days.
import mongoose from 'mongoose';
import { loadEnv } from '../../src/config/env.js';
import { Ball, Commentary, connectDb, InningsRecord, Match, OverResult } from '../../src/database/models.js';
import { startTestMongo } from '../../src/database/devMongo.js';
import { applyDelivery, createMatchState } from '../../src/modules/cricket/engine.js';
import { generateDelivery } from '../../src/modules/cricket/generator.js';
import { MATCHES } from '../../src/modules/cricket/teams.js';
import { Cleaner } from '../../src/modules/matches/cleanup.js';
import { publicInnings } from '../../src/modules/matches/match.service.js';

const HOUR = 3_600_000;
const STEP = HOUR / 6;
const env = loadEnv({});
const days = Number(process.argv[2] ?? 5);
const LINE = 'A stand-in for one line of commentary, as long as they usually are.';
const gapAfter = {
  demo: () => env.BALL_INTERVAL_MS,
  feature: (ball) => (ball.overComplete || ball.inningsComplete ? env.SIMULATOR_OVER_BREAK_MS : env.SIMULATOR_BALL_INTERVAL_MS),
};

/** Everything a match saves until `end`. */
function* bowl(m, end) {
  while (m.next <= end) {
    if (m.state.complete) m.state = createMatchState(m.teams, { loop: m.state.loop + 1 });
    const delivery = generateDelivery(m.state);
    const { state, ball } = applyDelivery(m.state, delivery);
    m.state = state;
    m.seq += 1;
    yield { state, ball, delivery, seq: m.seq, ts: m.next };
    m.next += gapAfter[m.id](ball);
  }
}

async function save(m, end) {
  const [balls, lines, overs, innings] = [[], [], [], []];
  for (const { state, ball, delivery, seq, ts } of bowl(m, end)) {
    const at = { matchId: m.id, seq };
    const key = { ...at, loop: ball.loop, innings: ball.innings };
    balls.push({ ...key, over: ball.over, ts, data: ball, delivery });
    lines.push({ ...at, text: LINE, source: 'auto' });
    if (ball.overComplete || ball.inningsComplete) overs.push({ ...key, over: ball.over, runs: ball.overRuns, wickets: ball.overWickets, inningsEnd: ball.inningsComplete, matchEnd: ball.matchComplete, settled: true });
    if (ball.inningsComplete) innings.push({ ...key, result: ball.result, card: publicInnings(state, state.innings[ball.innings - 1]), summary: { headline: LINE, highlights: [LINE, LINE, LINE], source: 'auto' } });
  }
  await Promise.all([[Ball, balls], [Commentary, lines], [OverResult, overs], [InningsRecord, innings]].map(([M, docs]) => docs.length && M.collection.insertMany(docs)));
  await Match.updateOne({ _id: m.id }, { $set: { title: m.id, seq: m.seq, state: m.state } }, { upsert: true });
}

const mongo = await startTestMongo();
await connectDb(mongo.getUri(), 'storage');
// MongoDB frees the space of a deleted entry 5 minutes later. The clean-up runs every 10, but here that
// is a fraction of a second, so without this nothing would be freed and the indexes would seem to grow.
await mongoose.connection.db.admin().command({ setParameter: 1, minSnapshotHistoryWindowInSeconds: 0 });
const cleaner = new Cleaner({ days: env.KEEP_DAYS });
const start = Date.now() - days * 24 * HOUR;
const matches = MATCHES.map(({ id, teams }) => ({ id, teams, seq: 0, next: start, state: createMatchState(teams) }));

const sizes = [];
let slowest = 0;
console.log(`keeping ${env.KEEP_DAYS} days\n day   balls bowled   balls kept   data + indexes`);
for (let t = STEP; t <= days * 24 * HOUR; t += STEP) {
  await Promise.all(matches.map((m) => save(m, start + t)));
  const began = performance.now();
  for (const m of matches) await cleaner.run(m.id, start + t);
  slowest = Math.max(slowest, performance.now() - began);
  if (t % (12 * HOUR)) continue;
  const { dataSize, indexSize } = await mongoose.connection.db.stats();
  const row = { day: t / HOUR / 24, mb: (dataSize + indexSize) / 1e6 };
  sizes.push(row);
  console.log(`${row.day.toFixed(1).padStart(4)}${matches.reduce((n, m) => n + m.seq, 0).toLocaleString('en').padStart(15)}${(await Ball.estimatedDocumentCount()).toLocaleString('en').padStart(13)}${`${row.mb.toFixed(0)} MB`.padStart(17)}`);
}

const whole = await Promise.all(matches.map(async ({ id, seq }) => {
  const first = await Ball.findOne({ matchId: id }).sort({ seq: 1 }).lean();
  return (await Ball.countDocuments({ matchId: id })) === seq - first.seq + 1;
}));
await mongoose.disconnect();
await mongo.stop();

const later = sizes.filter((s) => s.day > env.KEEP_DAYS).map((s) => s.mb);
const steady = later.length > 1 && Math.max(...later) <= later[0] * 1.05;
console.log(`slowest clean-up of both matches: ${slowest.toFixed(0)} ms`);
console.log(`${steady ? 'PASS' : 'FAIL'}  the size stops growing once ${env.KEEP_DAYS} days are kept`);
console.log(`${whole.every(Boolean) ? 'PASS' : 'FAIL'}  no ball is missing between the oldest one kept and the latest`);
process.exit(steady && whole.every(Boolean) ? 0 : 1);
