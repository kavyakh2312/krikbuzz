import { setTimeout as wait } from 'node:timers/promises';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Ball, InningsRecord, Match, OverResult } from '../../src/database/models.js';
import { MatchService } from '../../src/modules/matches/match.service.js';
import { MatchRunner } from '../../src/simulator/runner.js';
import { Bus } from '../../src/realtime/bus.js';
import { boot, range, until } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(() => t.close());
beforeEach(() => vi.restoreAllMocks());

const log = pino({ level: 'silent' });
const seqNow = async () => (await Match.findById('demo').lean()).seq;
const process2 = () => new MatchService({ bus: t.bus, log }); // its own queue, like another process

/** Bowl, but "die" after the ball is stored and before the match moves to it. */
async function dieMidBall(options) {
  const spy = vi.spyOn(Match, 'updateOne').mockRejectedValueOnce(new Error('killed'));
  await expect(process2().bowl('demo', options)).rejects.toThrow('killed');
  spy.mockRestore();
}

function simulator(intervalMs, options) {
  const idle = async () => {};
  const bus = new Bus({ log });
  const matches = new MatchService({ bus, log });
  const jobs = { predictions: { settle: idle }, commentary: { run: idle }, summaries: { run: idle }, cleaner: { run: idle }, push: { onBall: idle } };
  return new MatchRunner({ ...jobs, matches, bus, log, intervalMs, ...options });
}

it('the next writer finishes a ball whose owner died, unchanged and shown once', async () => {
  await t.bowl(3);
  const c = t.ws('matchId=demo');
  await until(() => c.all.some((m) => m.type === 'welcome'));
  await dieMidBall({ force: 'six' });
  const orphan = await Ball.findOne({ seq: 4 }).lean();
  expect(orphan.data.batRuns).toBe(6);
  await wait(700); // longer than the hub's poll
  expect(await seqNow()).toBe(3);
  expect(c.seqs).toEqual([]); // not shown while its over could still take predictions

  expect((await t.matches.bowl('demo')).seq).toBe(5);
  await until(() => c.seqs.length === 2);
  expect(c.seqs).toEqual([4, 5]);
  expect(c.balls[0]).toMatchObject({ batRuns: 6, ts: orphan.ts });
  expect(await Ball.findOne({ seq: 4 }).lean()).toEqual(orphan);
  c.close();
});

it('a finished ball leaves the same state as an uninterrupted one', async () => {
  await dieMidBall({ force: 'four' });
  const [{ state: before }, { delivery }] = await Promise.all([Match.findById('demo').lean(), Ball.findOne().sort({ seq: -1 }).lean()]);
  const { applyDelivery } = await import('../../src/modules/cricket/engine.js');
  const twin = applyDelivery(before, delivery).state;
  const from = await seqNow();
  const ball = await process2().bowl('demo', { runner: { id: 'standby', after: from } });
  expect(ball.seq).toBe(from + 1);
  const after = await Match.findById('demo').lean();
  expect(after.state).toEqual(JSON.parse(JSON.stringify(twin)));
  expect(after.bowler).toBe('standby');
});

it('a death on the last ball of an innings keeps one result, one card, and settles only once visible', async () => {
  let done = false;
  while (!done) {
    const { state } = await Match.findById('demo').lean();
    if (state.current === 1 && state.innings[0].wickets === 9) {
      await dieMidBall({ force: 'wicket' });
      done = (await Ball.findOne().sort({ seq: -1 }).lean()).data.inningsComplete;
    } else await t.bowl(1, { force: 'wicket' });
  }
  const last = (await Ball.findOne().sort({ seq: -1 }).lean()).seq;
  await t.predictions.settle('demo');
  expect((await OverResult.findOne({ seq: last }).lean()).settled).toBe(false);
  await t.bowl(1);
  await t.predictions.settle('demo');
  expect((await OverResult.find({ seq: last }).lean()).map((r) => r.settled)).toEqual([true]);
  expect(await InningsRecord.countDocuments({ loop: 1, innings: 1 })).toBe(1);
});

it('one simulator leads, a standby takes over on the next beat, and a stalled leader steps down', async () => {
  const sims = range(1, 3).map(() => simulator(400));
  await Promise.all(sims.map((s) => s.start()));
  const leader = () => sims.find((s) => s.leader && s.running && !s.frozen);
  await until(leader);
  await wait(1500);
  expect(sims.filter((s) => s.leader)).toHaveLength(1);

  // Freeze the leader without a clean stop, as a crash or a long pause would.
  const old = leader();
  const from = await seqNow();
  let thaw;
  const real = old.matches.bowl.bind(old.matches);
  old.matches.bowl = async (...a) => { await new Promise((r) => { thaw = r; }); return real(...a); };
  old.frozen = true;
  await until(() => leader(), 3000);
  await wait(1000);
  thaw();
  await until(() => !old.leader, 1000);
  old.matches.bowl = real;
  expect(sims.filter((s) => s.leader)).toHaveLength(1);
  await Promise.all(sims.map((s) => s.stop()));

  const balls = await Ball.find({ seq: { $gte: from } }).sort({ seq: 1 }).lean();
  expect(balls.map((b) => b.seq)).toEqual(range(from, balls.at(-1).seq));
  const gaps = balls.slice(1).map((b, i) => b.ts - balls[i].ts);
  expect(Math.max(...gaps)).toBeLessThan(400 + 250 + 250); // beat, grace, and slack for a busy machine
  expect((await Match.findById('demo').lean()).bowler).toBeUndefined();
});

it('waits longer between overs, and a standby does not mistake the break for a crash', async () => {
  const sims = range(1, 2).map(() => simulator(120, { overBreakMs: 900 }));
  const from = await seqNow();
  await Promise.all(sims.map((s) => s.start()));
  await until(async () => (await Ball.countDocuments({ seq: { $gt: from + 1 }, 'data.overComplete': true })) >= 2, 15_000);
  await wait(1100);
  const leaders = sims.filter((s) => s.leader);
  await Promise.all(sims.map((s) => s.stop()));
  const balls = await Ball.find({ seq: { $gt: from } }).sort({ seq: 1 }).lean();
  const breaks = balls.slice(1).flatMap((b, i) => (balls[i].data.overComplete || balls[i].data.inningsComplete ? [b.ts - balls[i].ts] : []));
  const usual = balls.slice(1).flatMap((b, i) => (balls[i].data.overComplete || balls[i].data.inningsComplete ? [] : [b.ts - balls[i].ts]));
  expect(breaks.length).toBeGreaterThanOrEqual(2);
  expect(Math.min(...breaks)).toBeGreaterThan(700);
  expect(usual.toSorted((a, b) => a - b)[Math.floor(usual.length / 2)]).toBeLessThan(400);
  expect(leaders).toHaveLength(1);
  expect(balls.map((b) => b.seq)).toEqual(range(from + 1, balls.at(-1).seq));
});

it('admin balls do not unseat the leader', async () => {
  const sim = simulator(200);
  await sim.start();
  await until(() => sim.leader);
  await Promise.all(range(1, 10).map(() => t.bowl(1)));
  await wait(500);
  expect(sim.leader).toBe(true);
  await sim.stop();
  const last = await seqNow();
  expect(await Ball.countDocuments()).toBe(last);
});

it('a writer that keeps losing to a rival burst still gets its ball', async () => {
  const from = await seqNow();
  const rival = process2();
  let bursting = true;
  const burst = (async () => { while (bursting) await rival.bowl('demo'); })();
  const mine = [];
  for (let i = 0; i < 15; i += 1) mine.push((await t.matches.bowl('demo')).seq);
  bursting = false;
  await burst;
  expect(new Set(mine).size).toBe(15);
  expect(await Ball.countDocuments({ seq: { $gt: from } })).toBe((await seqNow()) - from);
});
