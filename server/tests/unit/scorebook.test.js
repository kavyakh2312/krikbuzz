import { describe, expect, it } from 'vitest';
import { applyDelivery, createMatchState, eligibleBowlers, runRate } from '../../src/modules/cricket/engine.js';
import { generateDelivery } from '../../src/modules/cricket/generator.js';
import { publicInnings } from '../../src/modules/matches/match.service.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { agree, rate } from '../scorebook.js';

const seeded = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

/** Wider than the simulator: every combination the rules allow, however unusual. */
function anything(state, random) {
  const one = (...list) => list[Math.floor(random() * list.length)];
  const inn = state.innings[state.current - 1];
  const fielder = one(...state.teams.find((t) => t.id === inn.bowlingId).players).name;
  const d = { kind: random() < 0.75 ? 'legal' : one('wide', 'noball') };
  if (!inn.over.started) d.bowlerId = one(...eligibleBowlers(state)).id;
  const type = random() < 0.12 ? one('bowled', 'caught', 'lbw', 'stumped', 'hit wicket', 'run out') : null;
  const barred = d.kind === 'noball' || inn.freeHit ? type !== 'run out' : d.kind === 'wide' && !['run out', 'stumped'].includes(type);
  if (type && !barred) d.wicket = { type, fielder, ...(type === 'run out' && { out: one('striker', 'nonStriker') }) };
  if (d.wicket && type !== 'run out') return d;
  const runs = d.wicket ? one(0, 1, 2) : one(0, 0, 0, 1, 1, 1, 2, 3, 4, 5, 6);
  if (d.kind === 'wide') d.wideRuns = Math.min(runs, 4);
  else d[one('batRuns', 'batRuns', 'batRuns', 'byes', 'legByes')] = runs;
  return d;
}

function playMatch(choose, random, overs, loop) {
  let state = createMatchState(DEMO_TEAMS, { oversPerInnings: overs, loop });
  const deliveries = [];
  const balls = [];
  while (!state.complete) {
    const d = choose(state, random);
    const r = applyDelivery(state, d);
    state = r.state;
    deliveries.push(d);
    balls.push(r.ball);
  }
  return { state, deliveries, balls };
}

describe('the engine and an independent scorebook agree on every figure', () => {
  it('after 400 whole simulated matches', () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const overs = [20, 5, 1, 2][seed % 4];
      const { state, deliveries, balls } = playMatch((s, random) => generateDelivery(s, { random }), seeded(seed), overs, 1 + (seed % 2));
      agree(state, deliveries, balls, overs, 1 + (seed % 2));
    }
  });

  it('after 600 matches of unusual balls: byes off no-balls, run-out runs, five wides', () => {
    const seen = new Set();
    for (let seed = 1; seed <= 600; seed += 1) {
      const overs = [20, 3, 1][seed % 3];
      const { state, deliveries, balls } = playMatch(anything, seeded(seed * 77), overs, 1);
      deliveries.forEach((d) => seen.add(`${d.kind} ${d.wicket?.type ?? ''}`.trim()));
      seen.add(state.result.winnerId ? (state.result.text.includes('run') ? 'defended' : 'chased') : 'tied');
      state.innings.forEach((i) => i.wickets === 10 && seen.add('all out'));
      agree(state, deliveries, balls, overs, 1);
    }
    // The random matches really did reach every kind of ball and every kind of ending.
    expect([...seen].sort()).toEqual([
      'all out', 'chased', 'defended', 'legal', 'legal bowled', 'legal caught', 'legal hit wicket', 'legal lbw', 'legal run out', 'legal stumped',
      'noball', 'noball run out', 'tied', 'wide', 'wide run out', 'wide stumped',
    ]);
  });

  it('after every single ball of 30 matches, not only at the end', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const random = seeded(seed * 991);
      let state = createMatchState(DEMO_TEAMS, { oversPerInnings: 4 });
      const deliveries = [];
      const balls = [];
      while (!state.complete) {
        const d = anything(state, random);
        const r = applyDelivery(state, d);
        state = r.state;
        deliveries.push(d);
        balls.push(r.ball);
        agree(state, deliveries, balls, 4, 1);
      }
    }
  });
});

/*
 * Worked out by hand, on paper, before the test was run. Two overs a side.
 * Falcons bat: Salvi and Rane open. Gill bowls over 1, then the second bowler over 2.
 */
it('a two-over innings worked out by hand', () => {
  let state = createMatchState(DEMO_TEAMS, { oversPerInnings: 2 });
  const [salvi, rane, three, four] = DEMO_TEAMS[0].players;
  const bowlers = DEMO_TEAMS[1].players.filter((p) => p.bowls);
  const [gill, second] = [bowlers.find((p) => p.name === 'Samar Gill'), bowlers.find((p) => p.name !== 'Samar Gill')];
  const keeper = DEMO_TEAMS[1].players[2].name;
  const balls = [];
  const bowl = (d) => { const r = applyDelivery(state, { kind: 'legal', ...d }); state = r.state; balls.push(r.ball); };
  bowl({ bowlerId: gill.id, batRuns: 1 }); //   0.1 Salvi 1.              1/0, Rane faces
  bowl({ kind: 'wide', wideRuns: 1 }); //       0.2 wide and a run: 2.     3/0, Salvi faces
  bowl({ batRuns: 4 }); //                      0.2 Salvi 5.               7/0
  bowl({ kind: 'noball', batRuns: 6 }); //      0.3 Salvi 11, no-ball.    14/0, free hit
  bowl({ wicket: { type: 'run out', fielder: keeper, out: 'nonStriker' }, batRuns: 1 }); // 0.3 Salvi 12, Rane run out for 0 (0 balls). 15/1
  bowl({ legByes: 1 }); //                      0.4: Salvi and Rane crossed, so number three faces: a leg bye. 16/1, Salvi faces
  bowl({}); //                                  0.5 dot.                  16/1
  bowl({ wicket: { type: 'caught', fielder: gill.name } }); // 0.6 Salvi c & b, 12 off 6. 16/2. Over ends: 16 runs, 2 wickets.
  bowl({ bowlerId: second.id, byes: 4 }); //    1.1 number three faces: four byes. 20/2
  bowl({ kind: 'wide', wicket: { type: 'stumped', fielder: keeper } }); // 1.2 wide, three stumped for 0 off 2. 21/3
  bowl({ batRuns: 3 }); //                      1.2 number five 3.        24/3, four faces
  bowl({ batRuns: 2 }); //                      1.3 four 2.               26/3
  bowl({ batRuns: 6 }); //                      1.4 four 8.               32/3
  bowl({}); //                                  1.5 dot
  bowl({ batRuns: 1 }); //                      1.6 four 9.               33/3
  const c = publicInnings(state, state.innings[0]);
  const row = (id) => (({ runs, balls: b, fours, sixes, dismissal }) => [runs, b, fours, sixes, dismissal])(c.batters.find((x) => x.id === id));
  expect([c.runs, c.wickets, c.legalBalls, c.ended]).toEqual([33, 3, 12, true]);
  expect(c.extras).toEqual({ wides: 3, noBalls: 1, byes: 4, legByes: 1 });
  expect(row(salvi.id)).toEqual([12, 6, 1, 1, `c & b ${gill.name}`]);
  expect(row(rane.id)).toEqual([0, 0, 0, 0, `run out (${keeper})`]);
  expect(row(three.id)).toEqual([0, 2, 0, 0, `st ${keeper} b ${second.name}`]);
  expect(row(four.id)).toEqual([9, 4, 0, 1, null]);
  const figures = (p) => (({ balls: b, runs, wickets, wides, noBalls, dots, maidens }) => [b, runs, wickets, wides, noBalls, dots, maidens])(c.bowlers.find((x) => x.id === p.id));
  // Gill: 1 + 2 wides + 4 + 7 + 1 = 15, not the leg bye. Second: 1 wide + 3 + 2 + 6 + 1 = 13, not the byes.
  expect(figures(gill)).toEqual([6, 15, 1, 2, 1, 3, 0]);
  expect(figures(second)).toEqual([6, 13, 1, 1, 0, 2, 0]);
  expect(c.fallOfWickets.map((w) => [w.wicket, w.runs, w.overs])).toEqual([[1, 15, '0.3'], [2, 16, '1.0'], [3, 21, '1.1']]);
  expect(c.overs.map((o) => [o.runs, o.wickets, o.total])).toEqual([[16, 2, 16], [17, 1, 33]]);
  expect(c.runRate).toBe(16.5);
  expect(state.innings[1].target).toBe(34);
  expect(balls.map((b) => b.label)).toEqual(['0.1', '0.2', '0.2', '0.3', '0.3', '0.4', '0.5', '0.6', '1.1', '1.2', '1.2', '1.3', '1.4', '1.5', '1.6']);
});

it('both round a run rate the same way at every score, also when it ends in exactly half a hundredth', () => {
  expect(runRate(107, 80)).toBe(8.03); // 8.025
  const differ = [];
  for (let balls = 1; balls <= 120; balls += 1) for (let runs = 0; runs <= 400; runs += 1) if (runRate(runs, balls) !== rate(runs, balls)) differ.push(`${runs} off ${balls}`);
  expect(differ).toEqual([]);
});
