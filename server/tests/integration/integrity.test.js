import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from '../../../shared/community/engine.js';
import { CommunityService } from '../../src/community/service.js';
import { Ball, InningsRecord, Match, OverResult } from '../../src/database/models.js';
import { MatchService, publicInnings } from '../../src/modules/matches/match.service.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { boot, range } from '../helpers.js';
import { fromEngine, ledger } from '../ledger.js';
import { agree, scorebook } from '../scorebook.js';

/*
 * What is stored, not only what the engines answer: balls written by rival servers, across a
 * restart and with writers dying, are read back from MongoDB and scored again from nothing.
 */

const log = pino({ level: 'silent' });
const quiet = { publish() {} };
let t;
beforeAll(async () => { t = await boot(); });
afterAll(() => t.close());

/** Read every ball back and score each loop with the independent scorebook. */
async function checkEverything() {
  const match = await Match.findById('demo').lean();
  const balls = await Ball.find({ matchId: 'demo' }).sort({ seq: 1 }).lean();
  expect(balls.map((b) => b.seq)).toEqual(range(1, match.seq));
  for (let loop = 1; loop <= match.state.loop; loop += 1) {
    const mine = balls.filter((b) => b.loop === loop);
    if (!mine.length) continue;
    const deliveries = mine.map((b) => b.delivery);
    if (loop === match.state.loop) agree(match.state, deliveries, mine.map((b) => b.data), 20, loop);
    const book = scorebook(DEMO_TEAMS, deliveries, 20, loop);
    for (const card of book.cards.filter((c) => c.rows.length)) {
      // Over results decide prediction points, so they are checked against the balls too.
      const overs = await OverResult.find({ matchId: 'demo', loop, innings: card.n }).sort({ over: 1 }).lean();
      expect(overs.map(({ over, runs, wickets }) => ({ over, runs, wickets }))).toEqual(card.perOver.map(({ over, runs, wickets }) => ({ over, runs, wickets })));
      const frozen = await InningsRecord.findOne({ matchId: 'demo', loop, innings: card.n }).lean();
      expect(Boolean(frozen)).toBe(card.ended);
      if (frozen) expect({ runs: frozen.card.runs, wickets: frozen.card.wickets, batters: frozen.card.batters, extras: frozen.card.extras }).toEqual({ runs: card.runs, wickets: card.wickets, batters: card.batters, extras: card.extras });
    }
  }
  return { match, balls };
}

describe('main matches', () => {
  it('three rival servers bowl a match and a half: every stored ball adds up, and nobody bowled the same one', async () => {
    const servers = range(1, 3).map(() => new MatchService({ bus: quiet, log }));
    const claimed = (await Promise.all(servers.map(async (s) => {
      const mine = [];
      for (let i = 0; i < 120; i += 1) mine.push((await s.bowl('demo')).seq);
      return mine;
    }))).flat();
    expect(new Set(claimed).size).toBe(360);
    const { match } = await checkEverything();
    expect(match.seq).toBe(360);
    expect(match.state.loop).toBeGreaterThanOrEqual(1);
  }, 90_000);

  it('carries on after a restart from the stored match, and still adds up', async () => {
    const before = await Match.findById('demo').lean();
    const after = new MatchService({ bus: quiet, log }); // nothing in memory, like a new process
    for (let i = 0; i < 40; i += 1) expect((await after.bowl('demo')).seq).toBe(before.seq + 1 + i);
    await checkEverything();
  });

  it('a ball can’t be stored twice or changed by asking again', async () => {
    const last = await Ball.findOne({ matchId: 'demo' }).sort({ seq: -1 }).lean();
    await expect(Ball.create({ ...last, _id: undefined, data: { ...last.data, runs: 99 } })).rejects.toThrow(/E11000/);
    expect(await Ball.findOne({ matchId: 'demo', seq: last.seq }).lean()).toEqual(last);
  });

  it('what the site shows is what the balls say', async () => {
    const { match } = (await t.api.get('/api/matches/demo')).body;
    const stored = await Match.findById('demo').lean();
    expect(match.scorecard).toEqual(JSON.parse(JSON.stringify(stored.state.innings.map((i) => publicInnings(stored.state, i)))));
  });
});

describe('friendly matches', () => {
  const squad = (id) => range(1, 5).map((i) => ({ id: `${id}${i}`, name: `${id === 'a' ? 'Asha' : 'Bilal'} ${i}` }));
  const as = (who, method, path, body) => t.api[method](`/api/community${path}`).set(who.auth).send(body);
  let owner;
  let one;
  let two;
  beforeAll(async () => {
    expect(await t.community.ready).toBe(true);
    owner = await t.fan('Olivia');
    one = t.community.service;
    two = new CommunityService({ models: one.models, bus: quiet, log });
  });
  async function match() {
    const { id } = (await as(owner, 'post', '/matches', { name: 'Two servers', visibility: 'public', overs: 3, you: { plays: false }, toss: { winner: 'a', chose: 'bat' }, teams: [{ name: 'Kings', players: squad('a') }, { name: 'Park', players: squad('b') }] }).expect(201)).body.match;
    await as(owner, 'post', `/matches/${id}/publish`, {}).expect(200);
    return id;
  }
  const user = () => ({ _id: owner.user.id });
  const START = { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' };
  const stored = async (id) => {
    const events = (await one.models.Event.find({ matchId: id }).sort({ seq: 1 }).lean()).map((e) => ({ seq: e.seq, at: e.at, type: e.type, ...e.data }));
    const m = await one.models.Match.findById(id).lean();
    return { m, events, setup: { teams: m.teams, overs: m.overs, rules: m.rules, toss: m.toss } };
  };

  it('two servers sent different balls for the same place: one counts, the other is told, nothing is lost', async () => {
    const id = await match();
    await one.score(id, user(), { base: 0, events: [{ id: randomUUID(), event: START }] });
    for (let base = 1; base <= 12; base += 1) {
      const s = build((await stored(id)).setup, (await stored(id)).events);
      const inn = s.innings.at(-1);
      const ball = (ran) => ({ type: 'ball', kind: 'valid', striker: inn.facing, other: inn.other, bowler: inn.bowler ?? s.bowling.find((b) => !b.barred).id, off: 'bat', ran });
      const got = await Promise.allSettled([one, two].map((server, i) => server.score(id, user(), { base, events: [{ id: randomUUID(), event: ball(i + 1) }] })));
      expect(got.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(got.find((r) => r.status === 'rejected').reason).toMatchObject({ status: 409, code: 'out_of_date' });
    }
    const { m, events, setup } = await stored(id);
    expect(events.map((e) => e.seq)).toEqual(range(1, 13));
    expect(fromEngine(build(setup, events))).toEqual(ledger(setup, events));
    expect(m.seq).toBe(13);
    expect(m.card.innings[0].runs).toBe(ledger(setup, events).innings[0].runs);
  });

  it('the same ball sent to two servers at the same moment counts once, and both say yes', async () => {
    const id = await match();
    await one.score(id, user(), { base: 0, events: [{ id: randomUUID(), event: START }] });
    for (let i = 0; i < 8; i += 1) {
      const base = 1 + i;
      const events = [{ id: `same-ball-${i}`, event: { type: 'ball', kind: 'wide', striker: 'a1', other: 'a2', bowler: 'b1' } }];
      const got = await Promise.all([one, two].map((server) => server.score(id, user(), { base, events })));
      expect(got.map((r) => r.accepted)).toEqual([[{ id: `same-ball-${i}`, seq: base + 1 }], [{ id: `same-ball-${i}`, seq: base + 1 }]]);
    }
    expect((await stored(id)).m.card.innings[0].runs).toBe(8);
  });

  it('an answer from before a ball is never given to someone who asks after it', async () => {
    const book = [{ seq: 1 }];
    const Event = { find: ({ seq }) => ({ sort: () => ({ lean: async () => book.filter((e) => e.seq > seq.$gt) }) }) };
    const server = new CommunityService({ models: { ...one.models, Event }, bus: quiet, log });
    // From a timer, as a routine look is. On a busy machine its answer and the news of a ball are dealt with in one go.
    const seen = await new Promise((resolve, reject) => {
      setTimeout(() => server.events('m').then(() => { book.push({ seq: 2 }); return server.events('m'); }).then(resolve, reject), 1);
    });
    expect(seen.map((e) => e.seq)).toEqual([1, 2]);
  });

  it('a correction and a new ball at the same moment never leave a mixture', async () => {
    const id = await match();
    const wide = { type: 'ball', kind: 'wide', striker: 'a1', other: 'a2', bowler: 'b1' };
    await one.score(id, user(), { base: 0, events: [START, wide, wide].map((event) => ({ id: randomUUID(), event })) });
    for (let i = 0; i < 6; i += 1) {
      const base = 3 + i;
      const undo = { type: 'revise', changes: [{ target: 2, event: i % 2 ? wide : null }] };
      const got = await Promise.allSettled([one.score(id, user(), { base, events: [{ id: randomUUID(), event: undo }] }), two.score(id, user(), { base, events: [{ id: randomUUID(), event: wide }] })]);
      expect(got.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const { m, events, setup } = await stored(id);
      expect(events.map((e) => e.seq)).toEqual(range(1, base + 1));
      expect(m.card.innings[0].runs).toBe(build(setup, events).innings[0].runs);
    }
  });
});
