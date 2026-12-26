import { describe, expect, it } from 'vitest';
import { ballsLeft, build, effective, RuleError, waysOut } from '../../../shared/community/engine.js';
import { fromPoint, middleOf, sectorOf, SECTORS, shotsOf, toPoint, totals } from '../../../shared/community/wheel.js';
import { howOut, line, resultText } from '../../../shared/community/words.js';
import { Score, setup } from '../community.js';

const code = (fn) => { try { fn(); } catch (e) { if (e instanceof RuleError) return e.code; throw e; } return null; };
/** First innings of a1's side made `total`; the chase is under way. */
const chase = (total, n = 5, options = {}) => {
  const m = new Score(n, options).start();
  for (let left = total; left > 0; left -= Math.min(left, 1)) m.ball({ kind: 'wide' });
  return m.add({ type: 'endInnings', reason: 'declared' }).start(['b1', 'b2'], 'a1');
};
const bat = (m, id) => m.inn.batters.find((b) => b.id === id);
const bowl = (m, id) => m.inn.bowlers.find((b) => b.id === id);

describe('the ten worked examples', () => {
  it('1. one run needed: running two adds one, a boundary four adds four', () => {
    const two = chase(4).runs(4).runs(2);
    expect(two.inn.runs).toBe(5);
    expect(two.state.result).toEqual({ kind: 'wickets', winner: 'b', margin: 4 });
    const four = chase(4).runs(4).runs(4);
    expect(four.inn.runs).toBe(8);
    expect(bat(four, 'b1')).toMatchObject({ runs: 8, fours: 2 });
  });
  it('2. a no-ball, then four leg byes to the rope', () => {
    const m = new Score().start().ball({ kind: 'noball', off: 'body', boundary: 4 });
    expect(m.inn).toMatchObject({ runs: 5, extras: { noBalls: 1, legByes: 4 }, facing: 'a1' });
    expect(bowl(m, 'b1')).toMatchObject({ runs: 1, overs: '0.0' });
    expect(bat(m, 'a1')).toMatchObject({ balls: 1, runs: 0 });
  });
  it('3. a wide to the rope is five wides, and nobody faced a ball', () => {
    const m = new Score().start().ball({ kind: 'wide', boundary: 4 });
    expect(m.inn).toMatchObject({ runs: 5, extras: { wides: 5 }, score: { overs: '0.0' } });
    expect(bowl(m, 'b1').runs).toBe(5);
    expect(bat(m, 'a1').balls).toBe(0);
  });
  it('4. three run, one short: two runs, and they stay where they finished', () => {
    const m = new Score().start().ball({ off: 'bat', ran: 3, short: 1 });
    expect(m.inn).toMatchObject({ runs: 2, facing: 'a2' });
  });
  it('5. one done, crossed on the second, and the throw goes for four', () => {
    const m = new Score().start().ball({ off: 'bat', ran: 1, crossed: true, boundary: 4, overthrow: true });
    expect(m.inn).toMatchObject({ runs: 6, facing: 'a1' });
    expect(bat(m, 'a1')).toMatchObject({ runs: 6, fours: 0, sixes: 0 });
  });
  it('6. run out going for the second at the keeper’s end: one run, and the new batter faces', () => {
    const m = new Score().start().wicket('run out', { off: 'bat', ran: 1, next: 'a3' }, { end: 'striker', by: ['b3'] });
    expect(m.inn).toMatchObject({ runs: 1, wickets: 1, facing: 'a3', other: 'a2' });
    expect(bowl(m, 'b1').wickets).toBe(0);
  });
  it('7. caught after they crossed: no runs, and the new batter faces', () => {
    const m = new Score().start().wicket('caught', { ran: 1, next: 'a3' }, { by: ['b4'] });
    expect(m.inn).toMatchObject({ runs: 0, facing: 'a3', other: 'a2' });
    expect(bowl(m, 'b1').wickets).toBe(1);
  });
  it('8. five penalty runs to the fielding side raise the target', () => {
    const m = chase(20).add({ type: 'penalty', to: 'a' });
    expect(m.state.target).toBe(26);
    expect(m.state.innings[0]).toMatchObject({ runs: 25, extras: { penalties: 5 } });
    expect(m.inn.facing).toBe('b1');
  });
  it('9. over called after five: the next ball starts the next over, and the innings keeps its overs', () => {
    const m = new Score(5, { overs: 2 }).start().dots(5).add({ type: 'over', how: 'end' });
    expect(m.inn.score.overs).toBe('1.0');
    expect(bowl(m, 'b1')).toMatchObject({ overs: '1.0', maidens: 1 });
    expect(ballsLeft(m.state)).toBe(6);
    m.dots(6);
    expect(m.state.status).toBe('break');
    expect(m.inn).toMatchObject({ ended: 'overs', score: { overs: '2.0' } });
  });
  it('10. five a side with one retired hurt for good: over at the third wicket', () => {
    const m = new Score().start().add({ type: 'out', how: 'retired hurt', player: 'a1', next: 'a3' });
    m.wicket('bowled', { next: 'a4' }).wicket('bowled', { next: 'a5' }).wicket('bowled', { next: 'none' });
    expect(m.inn).toMatchObject({ wickets: 3, ended: 'all out' });
    expect(bat(m, 'a1').status).toBe('hurt');
  });
});

describe('overs and bowlers', () => {
  it('counts overs and balls, never a decimal', () => {
    const m = new Score().start().dots(6).dots(6).dots(6).dots(4);
    expect(m.inn.score.overs).toBe('3.4');
    expect(ballsLeft(m.state)).toBe(8);
  });
  it('a wide, a no-ball and a dead ball don’t count', () => {
    const m = new Score().start().ball({ kind: 'wide' }).ball({ kind: 'noball' }).ball({ kind: 'dead' });
    expect(m.inn).toMatchObject({ runs: 2, score: { overs: '0.0' } });
    expect(m.last.runs).toBe(0);
  });
  it('an over the umpire lets run on has a seventh ball, and counts as one over', () => {
    const m = new Score().start().dots(6).add({ type: 'over', how: 'carry' });
    expect(ballsLeft(m.state)).toBe(25);
    expect(m.inn).toMatchObject({ bowler: 'b1', facing: 'a1' });
    m.runs(1);
    expect(m.inn.score.overs).toBe('1.0');
    expect(m.inn.overs[0].valid).toBe(7);
    expect(m.inn.facing).toBe('a1'); // one run, then the ends swap
  });
  it('the last over of an innings can run on too', () => {
    const m = new Score(5, { overs: 1 }).start().dots(6);
    expect(m.state.status).toBe('break');
    m.add({ type: 'over', how: 'carry' });
    expect(m.state.status).toBe('live');
    m.runs(2);
    expect(m.inn).toMatchObject({ runs: 2, ended: 'overs' });
  });
  it('nobody bowls two overs in a row, or parts of two', () => {
    const m = new Score().start().dots(6);
    expect(code(() => m.add({ type: 'bowler', player: 'b1' }))).toBe('bowler_twice');
    m.add({ type: 'bowler', player: 'b2' }).dots(3).add({ type: 'bowler', player: 'b3' }).dots(3);
    expect(m.inn.bowlers.map((b) => [b.id, b.overs])).toEqual([['b1', '1.0'], ['b2', '0.3'], ['b3', '0.3']]);
    for (const id of ['b2', 'b3']) expect(code(() => m.add({ type: 'bowler', player: id }))).toBe('bowler_twice');
    expect(m.state.bowling.find((b) => b.id === 'b2').barred).toMatch(/last over/);
    m.add({ type: 'bowler', player: 'b1' });
    expect(code(() => m.dots(1).add({ type: 'bowler', player: 'a3' }))).toBe('not_in_team');
  });
  it('local rules: overs per bowler, and two in a row', () => {
    const m = new Score(5, { overs: 6, rules: { maxOvers: 1, consecutive: true } }).start().dots(6);
    expect(code(() => m.add({ type: 'bowler', player: 'b1' }))).toBe('bowler_limit');
    const again = new Score(5, { rules: { consecutive: true } }).start().dots(6).add({ type: 'bowler', player: 'b1' });
    expect(again.inn.bowler).toBe('b1');
  });
  it('a maiden is spoiled by a wide or a bat run, not by byes', () => {
    expect(bowl(new Score().start().dots(5).ball({ off: 'none', ran: 2 }), 'b1').maidens).toBe(1);
    expect(bowl(new Score().start().dots(5).ball({ kind: 'wide' }).dots(1), 'b1').maidens).toBe(0);
  });
  it('ends swap after an over, and after odd runs', () => {
    const m = new Score().start().runs(1);
    expect(m.inn.facing).toBe('a2');
    m.dots(4).runs(1);
    expect(m.inn.facing).toBe('a2'); // a1 took the single, then the over ended
  });
});

describe('runs', () => {
  it('0 to 6 off the bat', () => {
    const m = new Score().start().runs(0, 1, 2, 3, 4, 6);
    expect(m.inn.runs).toBe(16);
    const all5 = new Score().start().ball({ off: 'bat', ran: 5 });
    expect(all5.inn).toMatchObject({ runs: 5, facing: 'a2' });
    const all4 = new Score().start().ball({ off: 'bat', ran: 4 });
    expect(bat(all4, 'a1')).toMatchObject({ runs: 4, fours: 0 });
  });
  it('a boundary counts what they ran if that is more, never both, and forgets short runs', () => {
    expect(new Score().start().ball({ off: 'bat', ran: 3, crossed: true, boundary: 4 }).inn).toMatchObject({ runs: 4, facing: 'a1' });
    expect(new Score().start().ball({ off: 'bat', ran: 5, boundary: 4 }).inn.runs).toBe(5);
    expect(new Score().start().ball({ off: 'bat', ran: 2, short: 1, boundary: 4 }).inn.runs).toBe(4);
  });
  it('an overthrow boundary keeps the runs done, minus short ones, and moves the batters', () => {
    expect(new Score().start().ball({ off: 'bat', ran: 1, boundary: 4, overthrow: true }).inn).toMatchObject({ runs: 5, facing: 'a2' });
    expect(new Score().start().ball({ off: 'bat', ran: 2, short: 1, boundary: 4, overthrow: true }).inn).toMatchObject({ runs: 5, facing: 'a1' });
  });
  it('a six must come off the bat', () => {
    for (const e of [{ off: 'body', boundary: 6 }, { kind: 'wide', boundary: 6 }, { off: 'bat', boundary: 6, overthrow: true }]) expect(code(() => new Score().start().ball(e))).toBe('six_needs_bat');
  });
  it('a no-ball six is seven, all charged to the bowler', () => {
    const m = new Score().start().ball({ kind: 'noball', off: 'bat', boundary: 6 });
    expect(m.inn).toMatchObject({ runs: 7, extras: { noBalls: 1 } });
    expect(bowl(m, 'b1').runs).toBe(7);
    expect(bat(m, 'a1')).toMatchObject({ runs: 6, balls: 1, sixes: 1 });
  });
  it('byes and leg byes go to the team, not the bowler', () => {
    const m = new Score().start().ball({ off: 'none', ran: 2 }).ball({ off: 'body', ran: 1 });
    expect(m.inn).toMatchObject({ runs: 3, extras: { byes: 2, legByes: 1 }, facing: 'a2' });
    expect(bowl(m, 'b1').runs).toBe(0);
  });
  it('no leg byes without a stroke: the batters go back', () => {
    expect(new Score().start().ball({ off: 'body', ran: 1, noStroke: true }).inn).toMatchObject({ runs: 0, facing: 'a1', score: { overs: '0.1' } });
  });
  it('a deliberate short run: nothing scored, five to the others, their captain picks who faces', () => {
    const e = { off: 'bat', ran: 2, short: 1, deliberate: true };
    expect(code(() => new Score().start().ball(e))).toBe('need_facing');
    const m = new Score().start().ball({ ...e, faces: 'a2' });
    expect(m.inn).toMatchObject({ runs: 0, facing: 'a2' });
    m.add({ type: 'endInnings', reason: 'declared' }).start(['b1', 'b2'], 'a1');
    expect(m.inn).toMatchObject({ runs: 5, extras: { penalties: 5 } }); // kept for their next innings
  });
  it('refuses runs that can’t be', () => {
    const m = new Score().start();
    expect(code(() => m.ball({ off: 'bat', ran: 1.5 }))).toBe('bad_runs');
    expect(code(() => m.ball({ off: 'bat', ran: -1 }))).toBe('bad_runs');
    expect(code(() => m.ball({ off: 'bat', ran: 1, short: 2 }))).toBe('bad_short');
    expect(code(() => m.ball({ ran: 1 }))).toBe('need_off');
    expect(code(() => m.ball({ kind: 'wide', off: 'bat' }))).toBe('wide_was_hit');
  });
});

describe('wickets', () => {
  const all = ['bowled', 'caught', 'lbw', 'stumped', 'hit wicket', 'hit twice', 'run out', 'obstructing'];
  const give = (kind, type, rules) => {
    const m = new Score(5, { rules }).start();
    if (rules?.freeHit) m.ball({ kind: 'noball' });
    return code(() => m.ball({ kind, off: type === 'caught' ? 'bat' : undefined, next: 'a3', wicket: { type, out: 'a1', end: 'striker' } }));
  };
  it('every dismissal on every kind of ball', () => {
    const ok = { valid: all, wide: ['stumped', 'hit wicket', 'run out', 'obstructing'], noball: ['hit twice', 'run out', 'obstructing'] };
    for (const kind of Object.keys(ok)) for (const type of all) if (!(kind === 'wide' && type === 'caught')) expect(give(kind, type) === null, `${type} on ${kind}`).toBe(ok[kind].includes(type));
    expect(give('valid', 'bowled', { freeHit: true })).toBe('not_out_this_way');
    expect(give('valid', 'run out', { freeHit: true })).toBeNull();
    expect(waysOut('wide', true)).toEqual(['run out', 'obstructing']);
  });
  it('credits the bowler for five of them only', () => {
    for (const type of all) {
      const m = new Score().start().ball({ off: type === 'caught' ? 'bat' : undefined, next: 'a3', wicket: { type, out: 'a1', end: 'striker', by: ['b2'] } });
      expect(bowl(m, 'b1').wickets, type).toBe(['bowled', 'caught', 'lbw', 'stumped', 'hit wicket'].includes(type) ? 1 : 0);
      expect(m.inn).toMatchObject({ wickets: 1, facing: 'a3', other: 'a2' });
    }
  });
  it('a stumping off a wide: one run, one wicket, no ball in the over', () => {
    const m = new Score().start().wicket('stumped', { kind: 'wide', next: 'a3' }, { by: ['b2'] });
    expect(m.inn).toMatchObject({ runs: 1, wickets: 1, score: { overs: '0.0' } });
  });
  it('the partner can be run out, at either end', () => {
    const m = new Score().start().ball({ off: 'bat', ran: 1, next: 'a3', wicket: { type: 'run out', out: 'a2', end: 'bowler', by: ['b2', 'b3'] } });
    expect(m.inn).toMatchObject({ runs: 1, facing: 'a1', other: 'a3' });
    expect(howOut(bat(m, 'a2').out, m.state.people)).toBe('run out (B2/B3)');
    expect(code(() => new Score().start().ball({ next: 'a3', wicket: { type: 'run out', out: 'a2' } }))).toBe('need_end');
    expect(code(() => new Score().start().ball({ next: 'a3', wicket: { type: 'bowled', out: 'a2' } }))).toBe('striker_only');
  });
  it('run out off a no-ball and off a wide', () => {
    for (const kind of ['noball', 'wide']) expect(new Score().start().ball({ kind, off: kind === 'noball' ? 'bat' : undefined, ran: 1, next: 'a3', wicket: { type: 'run out', out: 'a1', end: 'bowler' } }).inn).toMatchObject({ runs: 2, wickets: 1, score: { overs: '0.0' }, other: 'a3' });
  });
  it('run out backing up: no ball counts', () => {
    const m = new Score().start().add({ type: 'out', how: 'run out', player: 'a2', by: ['b1'], next: 'a3' });
    expect(m.inn).toMatchObject({ wickets: 1, facing: 'a1', other: 'a3', score: { overs: '0.0' } });
    expect(bowl(m, 'b1').wickets).toBe(0);
    expect(code(() => new Score().start().add({ type: 'out', how: 'run out', player: 'a1' }))).toBe('not_backing_up');
  });
  it('obstructing: completed runs count, unless it stopped a catch', () => {
    const runs = new Score().start().wicket('obstructing', { off: 'bat', ran: 1, crossed: true, next: 'a3' });
    expect(runs.inn).toMatchObject({ runs: 1, facing: 'a3', other: 'a2' });
    const stopped = new Score().start().wicket('obstructing', { off: 'bat', ran: 1, next: 'a3' }, { prevented: true, faces: 'other' });
    expect(stopped.inn).toMatchObject({ runs: 0, facing: 'a2', other: 'a3' });
    expect(code(() => new Score().start().wicket('obstructing', { off: 'bat', next: 'a3' }, { prevented: true }))).toBe('need_facing');
  });
  it('timed out: a wicket with no ball', () => {
    const m = new Score().start().wicket('bowled').add({ type: 'out', how: 'timed out', player: 'a3', next: 'a4' });
    expect(m.inn).toMatchObject({ wickets: 2, facing: 'a4', score: { overs: '0.1' } });
    expect(bat(m, 'a3')).toMatchObject({ balls: 0, status: 'out' });
  });
  it('retired hurt may come back; retired out needs the other captain or a local rule', () => {
    const m = new Score().start().runs(2).add({ type: 'out', how: 'retired hurt', player: 'a1', next: 'a3' });
    expect(m.inn.wickets).toBe(0);
    m.wicket('bowled', { next: 'a1' }).runs(1);
    expect(bat(m, 'a1')).toMatchObject({ runs: 3, status: 'batting' });
    const out = new Score().start().add({ type: 'out', how: 'retired out', player: 'a1', next: 'a3' });
    expect(out.inn.wickets).toBe(1);
    expect(code(() => out.wicket('bowled', { next: 'a1' }))).toBe('needs_consent');
    expect(out.wicket('bowled', { next: 'a1', agreed: true }).inn.facing).toBe('a1');
    const rule = new Score(5, { rules: { retiredReturn: true } }).start().add({ type: 'out', how: 'retired out', player: 'a1', next: 'a3' });
    expect(rule.wicket('bowled', { next: 'a1' }).inn.facing).toBe('a1');
  });
  it('nobody is at both ends, bats twice, or bats while a batter is missing', () => {
    const m = new Score().start();
    expect(code(() => m.wicket('bowled', { next: 'a2' }))).toBe('already_batting');
    expect(code(() => new Score().start(['a1', 'a1']))).toBe('need_openers');
    m.wicket('bowled', { next: 'a3' });
    expect(code(() => m.wicket('bowled', { next: 'a1' }))).toBe('already_out');
    m.wicket('bowled');
    expect(m.state.needs).toBe('batter');
    expect(code(() => m.dots(1))).toBe('need_batter');
    expect(m.add({ type: 'batter', player: 'a4' }).inn.facing).toBe('a4');
  });
  it('a wicket on the last ball of an over: the new batter is at the other end', () => {
    const m = new Score().start().dots(5).wicket('bowled', { next: 'a3' });
    expect(m.inn).toMatchObject({ facing: 'a2', other: 'a3', score: { overs: '1.0' } });
  });
});

describe('innings and results', () => {
  it('teams of 2, 3, 5, 6, 8, 11 and 15 are all out one short', () => {
    for (const n of [2, 3, 5, 6, 8, 11, 15]) {
      const m = new Score(n, { overs: 20 }).start();
      for (let i = 3; i <= n; i += 1) m.wicket('bowled', { next: `a${i}` });
      expect(m.state.status, `${n} a side`).toBe('live');
      m.wicket('bowled');
      expect(m.inn, `${n} a side`).toMatchObject({ wickets: n - 1, ended: 'all out' });
    }
  });
  it('refuses unequal teams, a missing toss and a second start', () => {
    const uneven = new Score();
    uneven.setup.teams[1].players.pop();
    expect(code(() => uneven.start())).toBe('unequal_teams');
    const noToss = new Score();
    noToss.setup.toss = null;
    expect(code(() => noToss.start())).toBe('no_toss');
    expect(code(() => new Score().start().start())).toBe('already_started');
  });
  it('the toss decides who bats', () => {
    expect(new Score(5, { chose: 'bowl' }).start(['b1', 'b2'], 'a1').inn.batting).toBe('b');
  });
  it('won by runs, by wickets, and tied', () => {
    const lost = chase(10, 2).wicket('bowled');
    expect(lost.state.result).toEqual({ kind: 'runs', winner: 'a', margin: 10 });
    expect(resultText(lost.state.result, lost.setup.teams)).toBe('Team A won by 10 runs');
    const won = chase(3).wicket('bowled', { next: 'b3' }).runs(4);
    expect(won.state.result).toEqual({ kind: 'wickets', winner: 'b', margin: 3 });
    expect(chase(4, 2).runs(4).wicket('bowled').state.result).toEqual({ kind: 'tie' });
  });
  it('a wide wins it: nothing after counts, not even a stumping', () => {
    const m = chase(4).runs(4).wicket('stumped', { kind: 'wide' });
    expect(m.inn).toMatchObject({ runs: 5, wickets: 0, ended: 'target' });
  });
  it('a run out after the winning run doesn’t count', () => {
    expect(chase(0).ball({ off: 'bat', ran: 1, wicket: { type: 'run out', out: 'b1', end: 'striker' } }).inn).toMatchObject({ runs: 1, wickets: 0, ended: 'target' });
  });
  it('penalty runs after the winning hit can bring the chase back', () => {
    const m = chase(3).runs(4).add({ type: 'penalty', to: 'a' });
    expect(m.state).toMatchObject({ status: 'live', target: 9, result: null });
    expect(m.runs(6).state.result.winner).toBe('b');
  });
  it('no ball after the end; abandoned has no winner', () => {
    const m = chase(3).runs(4);
    expect(code(() => m.dots(1))).toBe('match_over');
    const off = new Score().start().runs(4).add({ type: 'finish', how: 'abandoned' });
    expect(off.state).toMatchObject({ status: 'done', result: { kind: 'abandoned' } });
    expect(code(() => off.dots(1))).toBe('match_over');
  });
  it('local rules: last batter alone, and a wicket limit', () => {
    const m = new Score(3, { rules: { lastAlone: true } }).start().wicket('bowled', { next: 'a3' }).wicket('bowled');
    expect(m.inn).toMatchObject({ alone: true, facing: 'a2', other: null, ended: null });
    m.runs(1);
    expect(m.inn.facing).toBe('a2');
    expect(m.wicket('bowled').inn).toMatchObject({ wickets: 3, ended: 'all out' });
    expect(new Score(11, { rules: { wickets: 2 } }).start().wicket('bowled', { next: 'a3' }).wicket('bowled').inn.ended).toBe('all out');
  });
  it('a free hit follows a no-ball, and lasts through a wide', () => {
    const m = new Score(5, { rules: { freeHit: true } }).start().ball({ kind: 'noball' }).ball({ kind: 'wide' }).dots(1);
    expect(m.last.freeHit).toBe(true);
    expect(m.inn.freeHit).toBe(false);
    expect(new Score().start().ball({ kind: 'noball' }).inn.freeHit).toBe(false);
  });
  it('replacing a player needs the rule, and can’t give a second innings', () => {
    const e = { type: 'replace', out: 'a1', in: { id: 'x1', name: 'New' } };
    expect(code(() => new Score().start().add(e))).toBe('rule_off');
    const m = new Score(5, { rules: { replacements: true } }).start();
    expect(code(() => m.add(e))).toBe('in_play');
    m.wicket('bowled', { next: 'a3' }).add(e);
    expect(code(() => m.wicket('bowled', { next: 'x1' }))).toBe('cannot_bat');
    m.add({ type: 'replace', out: 'a5', in: { id: 'x2', name: 'Late' } });
    expect(m.wicket('bowled', { next: 'x2' }).inn.facing).toBe('x2');
  });
  it('partnerships and fall of wickets', () => {
    const m = new Score().start().runs(4, 1).wicket('bowled', { next: 'a3' }).runs(2);
    expect(m.inn.stands).toMatchObject([{ wicket: 1, runs: 5, balls: 3, broken: true }]);
    expect(m.inn.stand).toMatchObject({ wicket: 2, runs: 2, balls: 1 });
    expect(m.inn.fow).toEqual([{ wicket: 1, runs: 5, overs: '0.3', player: 'a2' }]);
  });
});

describe('corrections', () => {
  const revise = (m, ...changes) => m.add({ type: 'revise', changes });
  it('undo, put back, and change an old ball', () => {
    const m = new Score().start().runs(1, 4);
    revise(m, { target: 3, event: null });
    expect(m.inn).toMatchObject({ runs: 1, facing: 'a2' });
    revise(m, { target: 3, event: { type: 'ball', kind: 'valid', off: 'bat', boundary: 4 } });
    expect(m.inn.runs).toBe(5);
    revise(m, { target: 2, event: { type: 'ball', kind: 'valid', off: 'bat', ran: 2 } });
    expect(m.inn.runs).toBe(6);
    expect(m.state.feed.at(-1).seq).toBe(3); // the ball keeps its number and its place
  });
  it('later balls keep who faced them', () => {
    const m = new Score().start().ball({ off: 'bat', ran: 1, striker: 'a1', other: 'a2' }).ball({ off: 'bat', boundary: 4, striker: 'a2', other: 'a1' });
    revise(m, { target: 2, event: { type: 'ball', kind: 'valid', off: 'bat', ran: 2, striker: 'a1', other: 'a2' } });
    expect(bat(m, 'a2').runs).toBe(4);
    expect(bat(m, 'a1').runs).toBe(2);
  });
  it('names the later ball that becomes impossible, and swapping the batters fixes it', () => {
    const m = new Score().start()
      .ball({ striker: 'a1', other: 'a2', next: 'a3', wicket: { type: 'bowled', out: 'a1' } })
      .ball({ off: 'bat', ran: 2, striker: 'a3', other: 'a2' });
    const dot = { target: 2, event: { type: 'ball', kind: 'valid', striker: 'a1', other: 'a2' } };
    let caught;
    try { revise(m, dot); } catch (e) { caught = e; }
    expect(caught).toMatchObject({ code: 'not_batting', seq: 3 });
    m.add({ type: 'revise', changes: [dot], swap: { from: 3, a: 'a1', b: 'a3' } });
    expect(m.inn).toMatchObject({ runs: 2, wickets: 0 });
    expect(bat(m, 'a1').runs).toBe(2);
    expect(bat(m, 'a3')).toBeUndefined();
  });
  it('undoing the last wicket reopens an innings, but not once the next has begun', () => {
    const m = new Score(2).start().wicket('bowled');
    expect(m.state.status).toBe('break');
    revise(m, { target: 2, event: null });
    expect(m.state.status).toBe('live');
    const n = new Score(2).start().wicket('bowled').start(['b1', 'b2'], 'a1');
    expect(code(() => revise(n, { target: 2, event: null }))).toBe('already_started');
  });
  it('a correction to something that isn’t there is refused', () => {
    expect(code(() => revise(new Score().start(), { target: 9, event: null }))).toBe('no_such_event');
  });
});

describe('the wheel', () => {
  it('matches the picture: eight parts, straight at the bottom, off side left for a right-hander', () => {
    expect(SECTORS.map((_, i) => sectorOf(middleOf(i)))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const [x, y] = toPoint(60, 1);
    expect(x).toBeLessThan(0);
    expect(y).toBeGreaterThan(0);
    expect(toPoint(60, 1, 'left')[0]).toBeGreaterThan(0);
    expect(toPoint(180, 1)[1]).toBeCloseTo(-1);
    expect(['Mid-off', 'Cover', 'Point', 'Third man'].map((n) => SECTORS.indexOf(n))).toEqual([20, 70, 100, 170].map(sectorOf));
    expect(['Mid-on', 'Midwicket', 'Square leg', 'Fine leg'].map((n) => SECTORS.indexOf(n))).toEqual([-20, -70, -100, -170].map(sectorOf));
  });
  it('a tap comes back to the same place for both hands', () => {
    for (const hand of ['right', 'left']) for (let a = -179; a <= 180; a += 7) expect(fromPoint(...toPoint(a, 0.7, hand), hand)).toEqual({ angle: a, distance: 0.7 });
  });
  it('takes its runs from the ball as it stands, and never counts extras', () => {
    const m = new Score().start().ball({ kind: 'noball', off: 'bat', boundary: 4 }).add({ type: 'shot', ball: 2, touch: 'hit', angle: 60, sector: 1, distance: 0.9 });
    m.ball({ off: 'none', ran: 2 }).runs(1).wicket('caught', { next: 'a3' }).add({ type: 'shot', ball: 6, touch: 'hit', sector: 6 });
    expect(totals(m.state.feed)).toMatchObject({ all: 5, known: 4, fours: 4, sixes: 0 });
    m.add({ type: 'revise', changes: [{ target: 2, event: { type: 'ball', kind: 'valid', off: 'bat', ran: 2 } }] });
    expect(totals(m.state.feed)).toMatchObject({ all: 3, known: 2, fours: 0 });
    expect(shotsOf(m.state.feed, { runs: 'W' })).toHaveLength(1);
    m.add({ type: 'revise', changes: [{ target: 2, event: { type: 'ball', kind: 'wide' } }] });
    expect(shotsOf(m.state.feed)).toHaveLength(1); // a wide has no direction
  });
});

/** A small seeded generator, so a failure can be run again. */
function dice(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

function randomMatch(seed) {
  const r = dice(seed);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const n = pick([2, 3, 5, 6, 8, 11]);
  const m = new Score(n, { overs: pick([1, 2, 3, 5, 7]), rules: { freeHit: r() < 0.3, lastAlone: r() < 0.2, consecutive: r() < 0.1 } });
  const events = [];
  let state = build(m.setup, events);
  const add = (e) => { const all = [...events, { at: 0, ...e, seq: events.length + 1 }]; state = build(m.setup, all); events.push(all.at(-1)); };
  const squad = (t) => m.setup.teams.find((x) => x.id === t).players.map((p) => p.id);
  for (let guard = 0; guard < 900 && state.status !== 'done'; guard += 1) {
    if (state.needs === 'start') {
      const batting = state.innings.length ? 'b' : 'a';
      add({ type: 'start', openers: squad(batting).slice(0, 2), bowler: squad(batting === 'a' ? 'b' : 'a')[0] });
      continue;
    }
    const inn = state.innings.at(-1);
    if (state.needs === 'batter') { add({ type: 'batter', player: pick(state.waiting).id, agreed: true }); continue; }
    if (state.needs === 'bowler') { add({ type: 'bowler', player: pick(state.bowling.filter((b) => !b.barred)).id }); continue; }
    if (r() < 0.02) { add({ type: 'penalty', to: pick(['a', 'b']) }); continue; }
    if (r() < 0.02 && !inn.alone) { add({ type: 'out', how: pick(['retired hurt', 'retired out', 'run out']), player: inn.other }); continue; }
    if (r() < 0.02 && inn.current?.valid === 5) { add({ type: 'over', how: 'end' }); continue; }
    const kind = pick(['valid', 'valid', 'valid', 'valid', 'valid', 'valid', 'wide', 'noball', 'dead']);
    const e = { type: 'ball', kind, striker: inn.facing, other: inn.other ?? undefined, bowler: inn.bowler };
    if (kind !== 'dead') {
      if (kind !== 'wide') e.off = pick(['bat', 'bat', 'bat', 'body', 'none']);
      e.ran = pick([0, 0, 1, 1, 2, 3]);
      if (e.ran && r() < 0.1) e.short = 1;
      if (r() < 0.2) { e.boundary = e.off === 'bat' && r() < 0.4 ? 6 : 4; if (r() < 0.2 && e.boundary === 4) e.overthrow = true; }
      if (r() < 0.15) {
        const type = pick(waysOut(kind, inn.freeHit));
        const free = ['run out', 'obstructing'].includes(type);
        e.wicket = { type, out: free && inn.other && r() < 0.5 ? inn.other : inn.facing, end: pick(['striker', 'bowler']), by: [] };
        if (free) { delete e.boundary; delete e.overthrow; }
        if (type === 'caught') e.off = 'bat';
        if (type === 'lbw' && e.off === 'bat') { e.off = 'body'; delete e.boundary; delete e.overthrow; }
      }
    }
    add(e);
  }
  return { setup: m.setup, events, state };
}

describe('always true, whatever happens', () => {
  const matches = Array.from({ length: 400 }, (_, i) => randomMatch(i + 1));
  it('every match ends, and there were thousands of balls', () => {
    expect(matches.every((m) => m.state.status === 'done')).toBe(true);
    expect(matches.reduce((n, m) => n + m.state.feed.filter((b) => b.type === 'ball').length, 0)).toBeGreaterThan(10_000);
  });
  it('the figures add up', () => {
    const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
    for (const { state } of matches) for (const inn of state.innings) {
      const x = inn.extras;
      expect(sum(inn.batters, (b) => b.runs) + x.wides + x.noBalls + x.byes + x.legByes + x.penalties).toBe(inn.runs);
      expect(sum(inn.bowlers, (b) => b.runs) + x.byes + x.legByes + x.penalties).toBe(inn.runs);
      expect(sum([...inn.stands, inn.stand].filter(Boolean), (s) => s.runs) + x.penalties).toBe(inn.runs);
      expect(sum(inn.overs, (o) => o.runs) + x.penalties).toBe(inn.runs);
      expect(inn.fow).toHaveLength(inn.wickets);
      expect(inn.wickets).toBeLessThanOrEqual(inn.limit);
      expect(inn.overs.length).toBeLessThanOrEqual(state.overs);
      const balls = state.feed.filter((b) => b.type === 'ball' && b.innings === inn.n);
      expect(sum(balls, (b) => b.runs)).toBe(inn.runs - x.penalties);
      for (const b of inn.batters) expect(sum(balls.filter((y) => y.striker === b.id), (y) => y.batRuns)).toBe(b.runs);
    }
  });
  it('playing the events again gives the same match', () => {
    for (const m of matches) expect(build(m.setup, structuredClone(m.events))).toEqual(m.state);
  });
  it('a corrected ball gives the same match as scoring it right the first time', () => {
    const plain = (s) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'revised' ? undefined : v)));
    let checked = 0;
    for (const m of matches.slice(0, 200)) {
      const target = m.events.find((e) => e.type === 'ball' && e.kind === 'valid' && !e.wicket && !e.boundary && e.seq > 3);
      if (!target) continue;
      const event = { ...target, off: 'bat', ran: (target.ran ?? 0) + 2, short: 0 };
      const right = m.events.map((e) => (e === target ? event : e));
      const fixed = [...m.events, { type: 'revise', seq: m.events.length + 1, changes: [{ target: target.seq, event }] }];
      let a; let b;
      try { a = plain(build(m.setup, right)); } catch (e) { a = [e.code, e.seq]; }
      try { b = plain(build(m.setup, fixed)); } catch (e) { b = [e.code, e.seq]; }
      expect(b).toEqual(a);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(100);
  });
  it('every ball has a line that names nobody and nothing that isn’t in it', () => {
    for (const m of matches.slice(0, 60)) for (const b of m.state.feed) {
      if (!['ball', 'out', 'penalty'].includes(b.type)) continue;
      const text = line(b, m.state.people, m.setup.teams);
      expect(text).toMatch(/\.$|!$/);
      expect(text).not.toMatch(/undefined|someone|null/);
      const allowed = [b.striker, b.other, b.bowler, b.player, b.wicket?.player].filter(Boolean).map((id) => m.state.people[id].name);
      for (const [name] of text.matchAll(/\b[AB]\d+\b/g)) expect(allowed).toContain(name);
    }
  });
  it('effective() leaves an untouched list as it is', () => { expect(effective(matches[0].events)).toEqual(matches[0].events); });
  it('a long match is rebuilt quickly', () => {
    const m = randomMatch(77);
    const s = setup(11, { overs: 100 });
    expect(s.teams[0].players).toHaveLength(11);
    const began = performance.now();
    for (let i = 0; i < 20; i += 1) build(m.setup, m.events);
    expect((performance.now() - began) / 20).toBeLessThan(50);
  });
});

describe('taking a ball back and putting it back', () => {
  const events = [
    { seq: 1, at: 1, type: 'start', openers: ['a1', 'a2'], bowler: 'b1' },
    { seq: 2, at: 2, type: 'ball', kind: 'valid', striker: 'a1', other: 'a2', bowler: 'b1', off: 'bat', boundary: 4 },
    { seq: 3, at: 3, type: 'revise', changes: [{ target: 2, event: null }] },
  ];
  const ball = (state) => state.feed.find((b) => b.seq === 2);

  it('is not called a correction when nothing changed', () => {
    const { seq, at, ...same } = events[1];
    const back = build(setup(3), [...events, { seq: 4, at: 4, type: 'revise', changes: [{ target: 2, event: { off: 'bat', ...same } }] }]);
    expect(ball(back).revised).toBeUndefined();
    expect(back.innings[0].runs).toBe(4);
  });

  it('is one when something did', () => {
    const { seq, at, ...same } = events[1];
    const back = build(setup(3), [...events, { seq: 4, at: 4, type: 'revise', changes: [{ target: 2, event: { ...same, boundary: 6 } }] }]);
    expect(ball(back).revised).toBe(4);
    expect(back.innings[0].runs).toBe(6);
  });
});
