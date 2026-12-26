/** One made-up ball per scene, for the lab and the tests. Never shown to fans. */
const ball = (play, over = {}) => ({
  seq: 1, kind: 'legal', runs: over.batRuns ?? 0, batRuns: 0, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }, boundary: null, wicket: null,
  batter: { id: 'b1', name: 'Arjun Salvi' }, bowler: { id: 'w1', name: 'Samar Gill' }, play, ...over,
});
const out = (type, play, over) => ball(play, { ...over, wicket: { type, playerId: 'b1', player: 'Arjun Salvi', text: over?.text ?? '', runs: 24, balls: 17 } });
const hit = (angle, air) => ({ contact: 'hit', angle, ...(air && { air }) });
const extras = (e) => ({ extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, ...e }, runs: Object.values(e).reduce((a, b) => a + b, 0) });

export const SAMPLES = {
  bowled: out('bowled', { contact: 'missed' }),
  lbw: out('lbw', { contact: 'pad' }),
  caught: out('caught', hit(38, true)),
  caughtLeg: out('caught', hit(-30, true), { seq: 2 }),
  caughtDeep: out('caught', hit(10, true), { seq: 3 }),
  caughtBehind: out('caught', hit(180, true)),
  caughtBowled: out('caught', hit(0, true), { text: 'c & b Samar Gill' }),
  runOut: out('run out', hit(-34)),
  runOutOne: out('run out', hit(30), { batRuns: 1, runs: 1 }),
  stumped: out('stumped', { contact: 'missed' }),
  hitWicket: out('hit wicket', { contact: 'missed' }),
  blocked: ball({ contact: 'blocked' }),
  missed: ball({ contact: 'missed' }),
  left: ball({ contact: 'left' }),
  pad: ball({ contact: 'pad' }),
  fielded: ball(hit(30)),
  one: ball(hit(-40), { batRuns: 1 }),
  two: ball(hit(48), { batRuns: 2 }),
  three: ball(hit(-20), { batRuns: 3 }),
  four: ball(hit(44), { batRuns: 4, boundary: 4 }),
  fourAir: ball(hit(-26, true), { batRuns: 4, boundary: 4 }),
  six: ball(hit(-34, true), { batRuns: 6, boundary: 6 }),
  sixStraight: ball(hit(12, true), { batRuns: 6, boundary: 6, seq: 2 }),
  wide: ball({ contact: 'left' }, { kind: 'wide', ...extras({ wides: 1 }) }),
  wideFour: ball({ contact: 'left' }, { kind: 'wide', ...extras({ wides: 5 }) }),
  noball: ball({ contact: 'blocked' }, { kind: 'noball', ...extras({ noBalls: 1 }) }),
  noballFour: ball(hit(30), { kind: 'noball', ...extras({ noBalls: 1 }), batRuns: 4, boundary: 4, runs: 5 }),
  byes: ball({ contact: 'missed' }, extras({ byes: 1 })),
  byesFour: ball({ contact: 'left' }, extras({ byes: 4 })),
  legByes: ball({ contact: 'pad' }, extras({ legByes: 1 })),
};
