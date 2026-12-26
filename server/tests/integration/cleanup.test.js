import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { Ball, ChatMessage, Commentary, InningsRecord, LeaderboardEntry, Match, OverResult, Prediction, User } from '../../src/database/models.js';
import { Cleaner } from '../../src/modules/matches/cleanup.js';
import { boot, range, until } from '../helpers.js';

const DAY = 86_400_000;
const MINUTE = 60_000;
const NOW = Date.now();

/** A match with `count` balls, one every 2 seconds, the last one just bowled. The first `old` are 3 days older. */
async function history(count, old, matchId = 'demo') {
  await Promise.all([Ball, Commentary, OverResult, InningsRecord].map((M) => M.deleteMany({ matchId })));
  const over = (seq) => Math.ceil(seq / 6);
  await Ball.insertMany(range(1, count).map((seq) => ({
    matchId, seq, loop: 1, innings: 1, over: over(seq), ts: NOW - (count - seq) * 2000 - (seq <= old ? 3 * DAY : 0), data: { label: `${over(seq) - 1}.${((seq - 1) % 6) + 1}`, runs: 1 },
  })));
  await Commentary.insertMany(range(1, count).map((seq) => ({ matchId, seq, text: `Line ${seq}`, source: 'auto' })));
  await OverResult.insertMany(range(1, Math.floor(count / 6)).map((n) => ({ matchId, loop: 1, innings: 1, over: n, seq: n * 6, runs: 6, wickets: 0, inningsEnd: false, matchEnd: false, settled: true })));
  await Match.updateOne({ _id: matchId }, { $set: { seq: count }, $unset: { cleared: 1 } });
}
const kept = async (Model, matchId = 'demo') => (await Model.find({ matchId }).sort({ seq: 1 }).lean()).map((d) => d.seq);
const clearedTo = async (matchId = 'demo') => (await Match.findById(matchId).lean()).cleared?.upTo ?? 0;

describe('what is deleted', () => {
  let t;
  beforeAll(async () => { t = await boot(); });
  afterAll(() => t.close());
  beforeEach(() => history(60, 30));
  const cleaner = (more) => new Cleaner({ days: 2, keepBalls: 20, ...more });

  it('says which balls are going first, and deletes them 10 minutes later', async () => {
    const c = cleaner();
    await c.run('demo', NOW);
    expect(await clearedTo()).toBe(30);
    await c.run('demo', NOW + 9 * MINUTE);
    expect(await kept(Ball)).toEqual(range(1, 60));

    await c.run('demo', NOW + 10 * MINUTE);
    expect(await kept(Ball)).toEqual(range(31, 60));
    expect(await kept(Commentary)).toEqual(range(31, 60));
    expect(await kept(OverResult)).toEqual([36, 42, 48, 54, 60]);
  });

  it('gives readers the 10 minutes even if the server restarts in between', async () => {
    await cleaner().run('demo', NOW);
    await cleaner().run('demo', NOW + MINUTE);
    expect(await kept(Ball)).toEqual(range(1, 60));
    await cleaner().run('demo', NOW + 10 * MINUTE);
    expect(await kept(Ball)).toEqual(range(31, 60));
  });

  it('keeps the latest balls however old they are, so a match that stood still for days carries on', async () => {
    await history(60, 60);
    const c = cleaner();
    await c.run('demo', NOW);
    await c.run('demo', NOW + 10 * MINUTE);
    expect(await kept(Ball)).toEqual(range(41, 60));
  });

  it('leaves no hole when two servers disagree about the time', async () => {
    await Ball.updateOne({ matchId: 'demo', seq: 12 }, { $set: { ts: NOW } });
    const c = cleaner();
    await c.run('demo', NOW);
    await c.run('demo', NOW + 10 * MINUTE);
    expect(await kept(Ball)).toEqual(range(12, 60));
  });

  it('takes a long backlog a piece at a time', async () => {
    const c = cleaner({ batch: 12 });
    const steps = [];
    for (let i = 0; i < 4; i += 1) {
      await c.run('demo', NOW + i * 10 * MINUTE);
      steps.push([await clearedTo(), (await kept(Ball))[0]]);
    }
    expect(steps).toEqual([[12, 1], [24, 13], [30, 25], [30, 31]]);
  });

  it('keeps an over that is not scored yet and an innings that has no summary yet', async () => {
    await OverResult.updateOne({ matchId: 'demo', seq: 12 }, { $set: { settled: false } });
    await InningsRecord.create([
      { matchId: 'demo', loop: 1, innings: 1, seq: 10, card: {}, summary: { headline: 'Done' } },
      { matchId: 'demo', loop: 1, innings: 2, seq: 20, card: {} },
      { matchId: 'demo', loop: 2, innings: 1, seq: 40, card: {}, summary: { headline: 'Recent' } },
    ]);
    const c = cleaner();
    await c.run('demo', NOW);
    await c.run('demo', NOW + 10 * MINUTE);
    expect(await kept(OverResult)).toEqual([12, 36, 42, 48, 54, 60]);
    expect(await kept(InningsRecord)).toEqual([20, 40]);
  });

  it('never touches people, points, predictions, chat or another match', async () => {
    await history(60, 30, 'feature');
    const { user } = await t.fan();
    await Prediction.create({ matchId: 'demo', userId: user.id, loop: 1, innings: 1, over: 2, bucket: '6-10', status: 'scored', runs: 6, points: 10 });
    await LeaderboardEntry.updateOne({ matchId: 'demo', userId: user.id }, { $set: { name: 'Fan', points: 10 } }, { upsert: true });
    await ChatMessage.create({ matchId: 'demo', userId: user.id, name: 'Fan', text: 'Hello', status: 'approved', moderatedBy: 'filter' });
    const count = () => Promise.all([User, Prediction, LeaderboardEntry, ChatMessage].map((M) => M.countDocuments()));
    const before = await count();
    const c = cleaner();
    await c.run('demo', NOW);
    await c.run('demo', NOW + 10 * MINUTE);
    expect(await kept(Ball)).toEqual(range(31, 60));
    expect(await count()).toEqual(before);
    expect(await kept(Ball, 'feature')).toEqual(range(1, 60));
  });

  it('asks the database for nothing between two runs', async () => {
    const c = cleaner();
    await c.run('demo', NOW);
    await history(60, 30); // forgets the announcement, so only the cleaner's own clock can hold it back
    await c.run('demo', NOW + 9 * MINUTE);
    expect(await clearedTo()).toBe(0);
  });
});

describe('what a viewer gets', () => {
  let t;
  beforeAll(async () => {
    t = await boot();
    await history(900, 700);
    await new Cleaner({ days: 2, keepBalls: 20 }).run('demo', NOW);
  });
  afterAll(() => t.close());
  const polled = () => new Promise((r) => { setTimeout(r, 600); }); // the hub looks at the match every 250 ms
  const get = (since) => t.api.get(`/api/matches/demo/balls?since=${since}`);

  it('starts the history at the oldest ball that is staying, as soon as that is announced', async () => {
    expect((await get(0)).body.balls.map((b) => b.seq)).toEqual(range(701, 900));
    expect((await get(650)).body.balls.map((b) => b.seq)).toEqual(range(701, 900));
    expect((await get(750)).body.balls.map((b) => b.seq)).toEqual(range(751, 900));
  });

  it('tells a viewer who reconnects after days where the history now starts', async () => {
    const c = t.ws('matchId=demo&since=5');
    await until(() => c.balls.length === 200);
    expect(c.all[0]).toMatchObject({ type: 'welcome', lastSeq: 900, replayFrom: 700 });
    expect(c.seqs).toEqual(range(701, 900));
    c.close();
  });

  it('hears about a clean-up while people are watching', async () => {
    const watching = t.ws('matchId=demo');
    await until(() => watching.all.some((m) => m.type === 'welcome'));
    await Match.updateOne({ _id: 'demo' }, { $set: { 'cleared.upTo': 710 } });
    await polled();
    const c = t.ws('matchId=demo&since=0');
    await until(() => c.seqs.at(-1) === 900);
    expect(c.seqs[0]).toBe(711);
    [watching, c].forEach((x) => x.close());
  });

  it('cuts a reader off rather than skip balls that were deleted under them', async () => {
    await Match.updateOne({ _id: 'demo' }, { $unset: { cleared: 1 } });
    await Ball.deleteMany({ matchId: 'demo', seq: { $gte: 100, $lte: 250 } });
    await polled();
    await expect(get(40)).rejects.toThrow();

    const c = t.ws('matchId=demo&since=40');
    expect(await c.closed).toBe(1011);
    expect(c.seqs).toEqual(range(41, 99).slice(0, c.seqs.length));
  });
});

describe('in the running app', () => {
  it('cleans up by itself, and keeps bowling', async () => {
    const dbName = `t_cleanup_${NOW}`;
    let t = await boot({ dbName });
    await t.bowl(1);
    await history(1100, 60);
    await t.close();
    t = await boot({ dbName, runner: true, env: { BALL_INTERVAL_MS: '100' } });
    await until(async () => (await clearedTo()) === 60);
    await until(async () => (await Match.findById('demo').lean()).seq > 1105);
    await t.close();
  });

  it('keeps 2 days unless told otherwise, and everything with 0', async () => {
    expect(loadEnv({}).KEEP_DAYS).toBe(2);
    expect(loadEnv({ KEEP_DAYS: '' }).KEEP_DAYS).toBe(2);
    expect(loadEnv({ KEEP_DAYS: '7' }).KEEP_DAYS).toBe(7);
    expect(() => loadEnv({ KEEP_DAYS: '-1' })).toThrow('KEEP_DAYS');

    const t = await boot();
    await history(60, 30);
    await new Cleaner({ days: 0, keepBalls: 20 }).run('demo', NOW);
    expect(await clearedTo()).toBe(0);
    await t.close();
  });
});
