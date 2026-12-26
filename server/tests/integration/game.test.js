import { afterAll, beforeAll, expect, it } from 'vitest';
import { LeaderboardEntry, Match, OverResult, Prediction } from '../../src/database/models.js';
import { boot, range, until } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); });
afterAll(() => t.close());

const predict = (fan, body) => t.api.post('/api/matches/demo/predictions').set(fan?.auth ?? {}).send(body);
const state = async () => (await Match.findById('demo').lean()).state;
const next = async () => (await t.api.get('/api/matches/demo')).body.match.nextPrediction;
const legal = (batRuns = 0) => ({ delivery: undefined, force: { 0: 'dot', 1: 'one', 4: 'four', 6: 'six' }[batRuns] });

it('locks on the first ball, allows one per over, and validates', async () => {
  const fan = await t.fan();
  expect((await predict(null, { innings: 1, over: 1, bucket: '0-5' })).status).toBe(401);
  const all = await Promise.all(range(1, 10).map((i) => predict(fan, { innings: 1, over: 1, bucket: ['0-5', '6-10', '11+'][i % 3] })));
  expect(all.map((r) => r.status).sort()).toEqual([201, ...Array(9).fill(409)]);
  expect(await Prediction.countDocuments({ userId: fan.user.id })).toBe(1);
  await t.bowl(1, legal());
  const late = await t.fan();
  expect((await predict(late, { innings: 1, over: 1, bucket: '0-5' })).body.error.code).toBe('over_locked');
  expect((await predict(late, { innings: 1, over: 2, bucket: '0-5' })).status).toBe(201);
  for (const bad of [{ innings: 1, over: 2, bucket: '5-9' }, { innings: 3, over: 2, bucket: '0-5' }, { innings: 1, over: 21, bucket: '0-5' }, { innings: 1, over: 2.5, bucket: '0-5' }, {}]) {
    expect((await predict(late, bad)).status).toBe(400);
  }
});

it('scores 10, 3 and 0 once, ranks, and survives repeat settling', async () => {
  while ((await state()).innings[0].over.started) await t.bowl(1, legal());
  const over = (await next()).over;
  const [a, b, c] = [await t.fan('Right'), await t.fan('Close'), await t.fan('Wrong')];
  await predict(a, { innings: 1, over, bucket: '11+' });
  await predict(b, { innings: 1, over, bucket: '6-10' });
  await predict(c, { innings: 1, over, bucket: '0-5' });
  await t.bowl(3, legal(4));
  expect(await Prediction.countDocuments({ over, status: 'scored' })).toBe(0); // not before the over ends
  await t.bowl(3, legal(0));
  await Promise.all([t.predictions.settle('demo'), t.predictions.settle('demo')].map((p) => p.catch(() => {})));
  await t.predictions.settle('demo');
  await OverResult.updateMany({}, { settled: false }); // as if we crashed before marking it done
  await t.predictions.settle('demo');
  const r = (await t.api.get('/api/matches/demo/leaderboard').set(c.auth)).body;
  const points = Object.fromEntries(r.leaderboard.map((x) => [x.name, x.points]));
  expect(points).toMatchObject({ Right: 10, Close: 3, Wrong: 0 });
  expect(r.leaderboard.map((x) => x.rank)).toEqual(range(1, r.leaderboard.length));
  expect(r.leaderboard[0].points).toBe(10);
  expect(r.me).toEqual(r.leaderboard.find((x) => x.name === 'Wrong'));
  const { predictions } = (await t.api.get('/api/matches/demo/predictions/me').set(a.auth)).body;
  expect(predictions[0]).toMatchObject({ status: 'scored', runs: 12, points: 10 });
});

it('an innings ending mid-over scores that over and voids the rest', async () => {
  while ((await state()).innings[0].over.started) await t.bowl(1, legal());
  const { over } = await next();
  const fan = await t.fan('Early');
  await predict(fan, { innings: 1, over, bucket: '0-5' });
  await predict(fan, { innings: 1, over: 20, bucket: '0-5' });
  await predict(fan, { innings: 2, over: 1, bucket: '11+' });
  let last;
  do [last] = await t.bowl(1, { force: 'wicket' }); while (!last.inningsComplete);
  await t.predictions.settle('demo');
  const by = Object.fromEntries((await Prediction.find({ userId: fan.user.id }).lean()).map((p) => [`${p.innings}.${p.over}`, p.status]));
  expect(by).toEqual({ [`1.${over}`]: 'scored', '1.20': 'void', '2.1': 'pending' });
});

it('the same over can be predicted again in the next loop, and points carry on', async () => {
  const fan = await t.fan('Loyal');
  let b;
  do [b] = await t.bowl(1, { force: 'six' }); while (!b.matchComplete);
  expect(await next()).toBeNull();
  await t.bowl(1);
  expect((await state()).loop).toBe(2);
  expect((await predict(fan, { innings: 1, over: 2, bucket: '0-5' })).status).toBe(201);
  const total = await LeaderboardEntry.findOne({ name: 'Right' }).lean();
  expect(total.points).toBe(10);
});
