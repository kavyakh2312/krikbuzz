import { describe, expect, it } from 'vitest';
import { applyDelivery, createMatchState, currentInnings, eligibleBowlers, formatOvers, nextOver, overStatus, runRate } from '../../src/modules/cricket/engine.js';
import { generateDelivery, OUTCOMES } from '../../src/modules/cricket/generator.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';

const start = (oversPerInnings = 20, loop = 1) => createMatchState(DEMO_TEAMS, { oversPerInnings, loop });
function play(state, ...deliveries) {
  const balls = [];
  for (const d of deliveries) {
    const r = applyDelivery(state, { kind: 'legal', bowlerId: eligibleBowlers(state)[0]?.id, ...d });
    state = r.state;
    balls.push(r.ball);
  }
  return { state, balls, inn: currentInnings(state), last: balls.at(-1) };
}
const seeded = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const dot = {};

describe('runs and strike', () => {
  it.each([[0, false], [1, true], [2, false], [3, true], [4, false], [6, false]])('%i off the bat', (batRuns, swaps) => {
    const { inn } = play(start(), { batRuns });
    expect(inn).toMatchObject({ runs: batRuns, legalBalls: 1, wickets: 0 });
    expect(inn.batters[0]).toMatchObject({ runs: batRuns, balls: 1, fours: +(batRuns === 4), sixes: +(batRuns === 6) });
    expect(inn.strikerId).toBe(swaps ? 'mum-2' : 'mum-1');
  });

  it('changes ends after an over, so a last-ball single keeps the strike', () => {
    expect(play(start(), dot, dot, dot, dot, dot, dot).inn.strikerId).toBe('mum-2');
    expect(play(start(), dot, dot, dot, dot, dot, { batRuns: 1 }).inn.strikerId).toBe('mum-1');
  });
});

describe('extras', () => {
  it('a wide scores one, is not a legal ball and is not faced', () => {
    const { inn, last } = play(start(), { kind: 'wide' });
    expect(inn).toMatchObject({ runs: 1, legalBalls: 0, extras: { wides: 1 } });
    expect(inn.batters[0].balls).toBe(0);
    expect(inn.bowlers[0]).toMatchObject({ runs: 1, balls: 0, wides: 1 });
    expect(last.label).toBe('0.1');
  });
  it('a wide to the rope scores five wides and does not change strike', () => {
    const { inn } = play(start(), { kind: 'wide', wideRuns: 4 });
    expect(inn).toMatchObject({ runs: 5, extras: { wides: 5 }, strikerId: 'mum-1' });
  });
  it('a no-ball adds one to bat runs, is faced, and gives a free hit', () => {
    const { inn } = play(start(), { kind: 'noball', batRuns: 4 });
    expect(inn).toMatchObject({ runs: 5, legalBalls: 0, freeHit: true, extras: { noBalls: 1 } });
    expect(inn.batters[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(inn.bowlers[0].runs).toBe(5);
  });
  it('a free hit survives a wide and ends with a legal ball', () => {
    expect(play(start(), { kind: 'noball' }, { kind: 'wide' }).inn.freeHit).toBe(true);
    expect(play(start(), { kind: 'noball' }, dot).inn.freeHit).toBe(false);
    expect(() => play(start(), { kind: 'noball' }, { wicket: { type: 'bowled' } })).toThrow(/free hit/);
  });
  it.each(['byes', 'legByes'])('%s count for the team, not the batter or bowler', (k) => {
    const { inn } = play(start(), { [k]: 1 });
    expect(inn).toMatchObject({ runs: 1, legalBalls: 1, strikerId: 'mum-2', extras: { [k]: 1 } });
    expect(inn.batters[0]).toMatchObject({ runs: 0, balls: 1 });
    expect(inn.bowlers[0].runs).toBe(0);
  });
});

describe('wickets', () => {
  it.each(['bowled', 'caught', 'lbw', 'stumped'])('%s credits the bowler and brings in number three', (type) => {
    const { inn, last } = play(start(), { batRuns: 1 }, { wicket: { type, fielder: 'Zaid Anwar' } });
    expect(inn).toMatchObject({ wickets: 1, strikerId: 'mum-3', nonStrikerId: 'mum-1' });
    expect(inn.bowlers[0].wickets).toBe(1);
    expect(last.wicket).toMatchObject({ type, playerId: 'mum-2' });
    expect(inn.partnerships[0]).toMatchObject({ runs: 1, balls: 2 });
  });
  it('a run out is not the bowler\'s, can remove the non-striker, and keeps completed runs', () => {
    const { inn } = play(start(), { batRuns: 1, wicket: { type: 'run out', out: 'nonStriker', fielder: 'Zaid Anwar' } });
    expect(inn).toMatchObject({ runs: 1, wickets: 1 });
    expect(inn.bowlers[0].wickets).toBe(0);
    expect(inn.batters[1].out).toBe(true);
    expect([inn.strikerId, inn.nonStrikerId].sort()).toEqual(['mum-1', 'mum-3']);
  });
  it('ends the innings at ten wickets, mid-over', () => {
    const { state, last } = play(start(), ...Array(10).fill({ wicket: { type: 'bowled' } }));
    expect(last).toMatchObject({ inningsComplete: true, overComplete: false, over: 2 });
    expect(state.current).toBe(2);
    expect(state.innings[0].overs).toHaveLength(2);
  });
});

describe('overs', () => {
  it('formats from legal balls, never floats', () => {
    expect([0, 5, 6, 33, 120].map(formatOvers)).toEqual(['0.0', '0.5', '1.0', '5.3', '20.0']);
    expect(runRate(47, 33)).toBe(8.55);
    expect(runRate(5, 0)).toBe(0);
  });
  it('needs six legal balls and counts extras in the over total', () => {
    const { inn, last } = play(start(), { kind: 'wide' }, { batRuns: 4 }, dot, { kind: 'noball' }, dot, dot, dot, { byes: 2 });
    expect(last).toMatchObject({ overComplete: true, overRuns: 8, label: '0.6' });
    expect(inn).toMatchObject({ legalBalls: 6, runs: 8 });
  });
  it('a maiden allows byes but not wides', () => {
    expect(play(start(), dot, dot, { byes: 1 }, dot, dot, dot).inn.bowlers[0].maidens).toBe(1);
    expect(play(start(), dot, dot, { kind: 'wide' }, dot, dot, dot, dot).inn.bowlers[0].maidens).toBe(0);
  });
  it('no bowler bowls two overs in a row', () => {
    const { state, inn } = play(start(), dot, dot, dot, dot, dot, dot);
    expect(eligibleBowlers(state).map((b) => b.id)).not.toContain(inn.lastBowlerId);
    expect(() => applyDelivery(state, { kind: 'legal', bowlerId: inn.lastBowlerId })).toThrow(/not allowed/);
  });
});

describe('results', () => {
  const over = Array(6).fill(dot);
  it('a chase ends on the winning run', () => {
    const { state, last } = play(start(1), ...over, { batRuns: 1 });
    expect(last).toMatchObject({ inningsComplete: true, matchComplete: true, nextPrediction: null });
    expect(state.result.text).toBe('Bhopal Arrows won by 10 wickets');
  });
  it('defending and tied', () => {
    expect(play(start(1), { batRuns: 4 }, dot, dot, dot, dot, dot, ...over).state.result.text).toBe('Jaipur Falcons won by 4 runs');
    expect(play(start(1), ...over, ...over).state.result).toMatchObject({ winnerId: null, text: 'Match tied' });
  });
  it('sides swap on the next loop', () => expect(currentInnings(start(20, 2)).teamId).toBe('del'));
});

describe('prediction windows', () => {
  it('locks an over on its first ball, even a wide', () => {
    const s = start();
    expect(nextOver(s)).toEqual({ innings: 1, over: 1 });
    expect(overStatus(s, 1, 1)).toBe('open');
    const { state } = play(s, { kind: 'wide' });
    expect(overStatus(state, 1, 1)).toBe('locked');
    expect(nextOver(state)).toEqual({ innings: 1, over: 2 });
    expect(overStatus(state, 1, 21)).toBe('invalid');
    expect(overStatus(state, 2, 1)).toBe('open');
  });
});

it('no ball of a whole match mutates the state it was given', () => {
  // Deep-frozen input: any write to shared data throws.
  const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
  let state = freeze(start());
  const random = seeded(7);
  while (!state.complete) state = freeze(applyDelivery(state, generateDelivery(state, { random })).state);
  expect(state.innings).toHaveLength(2);
});

it('200 random matches always finish and always add up', () => {
  const totals = [];
  for (let seed = 1; seed <= 200; seed += 1) {
    let state = start();
    const random = seeded(seed);
    let n = 0;
    while (!state.complete) {
      ({ state } = applyDelivery(state, generateDelivery(state, { random })));
      if ((n += 1) > 600) throw new Error('never finished');
    }
    for (const i of state.innings) {
      const sum = (rows, k) => rows.reduce((t, r) => t + r[k], 0);
      const ex = i.extras;
      expect(sum(i.batters, 'runs') + ex.wides + ex.noBalls + ex.byes + ex.legByes).toBe(i.runs);
      expect(sum(i.bowlers, 'runs') + ex.byes + ex.legByes).toBe(i.runs);
      expect(sum(i.overs, 'runs')).toBe(i.runs);
      expect(sum(i.partnerships, 'runs')).toBe(i.runs);
      expect(sum(i.bowlers, 'balls')).toBe(i.legalBalls);
      expect(i.batters.filter((b) => b.out)).toHaveLength(i.wickets);
      expect(Math.max(...i.bowlers.map((b) => b.balls))).toBeLessThanOrEqual(24);
    }
    totals.push(state.innings[0].runs);
  }
  const mean = totals.reduce((a, b) => a + b) / totals.length;
  expect(mean).toBeGreaterThan(130);
  expect(mean).toBeLessThan(195);
});

it.each(OUTCOMES)('forced outcome "%s" is always a valid delivery', (force) => {
  let state = start();
  for (let i = 0; i < 60 && !state.complete; i += 1) ({ state } = applyDelivery(state, generateDelivery(state, { force })));
});

describe('how a ball was played', () => {
  const bowl = (state, force, random) => applyDelivery(state, generateDelivery(state, { force, random }));

  it('always agrees with the result it belongs to', () => {
    const random = seeded(11);
    let state = start();
    const seen = new Set();
    for (let i = 0; i < 6000; i += 1) {
      if (state.complete) state = start(20, state.loop + 1);
      const r = bowl(state, undefined, random);
      ({ state } = r);
      const { ball } = r;
      const { contact, angle, air } = ball.play;
      const type = ball.wicket?.type;
      seen.add(type ?? contact);
      if (ball.batRuns || type === 'caught' || type === 'run out') expect(contact).toBe('hit');
      if (ball.batRuns === 6 || type === 'caught') expect(air).toBe(true);
      if (ball.extras.byes || ['bowled', 'stumped', 'hit wicket'].includes(type)) expect(contact).not.toBe('hit');
      if (type === 'lbw' || ball.extras.legByes) expect(contact).toBe('pad');
      if (contact === 'hit') expect(angle === 180 || Math.abs(angle) <= 70).toBe(true);
      else expect(angle).toBeUndefined();
    }
    expect([...seen].sort()).toEqual(['blocked', 'bowled', 'caught', 'hit', 'hit wicket', 'lbw', 'left', 'missed', 'pad', 'run out', 'stumped']);
  });

  it('marks a free hit until a legal ball is bowled', () => {
    let state = start();
    const flags = ['noball', 'wide', 'dot', 'dot'].map((f) => { const r = bowl(state, f); ({ state } = r); return Boolean(r.ball.freeHit); });
    expect(flags).toEqual([false, true, true, false]);
  });

  it('hit wicket is the bowler\'s wicket, and can\'t happen on a free hit', () => {
    let r = bowl(start(), 'hit wicket');
    expect(r.ball.wicket).toMatchObject({ type: 'hit wicket', text: `hit wicket b ${r.ball.bowler.name}` });
    expect(r.ball.bowling.wickets).toBe(1);
    r = bowl(bowl(start(), 'noball').state, 'hit wicket');
    expect(r.ball.wicket.type).toBe('run out');
  });
});
