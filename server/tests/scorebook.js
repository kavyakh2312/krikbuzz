import { expect } from 'vitest';
import { DEMO_TEAMS } from '../src/modules/cricket/teams.js';
import { publicInnings } from '../src/modules/matches/match.service.js';

/*
 * A second scorer for the main matches, written from the rules and sharing no code with
 * the engine. It walks the balls once to note who was where, like a scorebook, then works
 * out every figure by adding up rows. The engine keeps running totals instead, so the
 * same mistake would have to be made twice, in two different ways, to go unnoticed.
 */

const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
const count = (rows, f) => rows.filter(f).length;
const oversText = (balls) => `${(balls - (balls % 6)) / 6}.${balls % 6}`;
/** Runs an over to two places, half going up. In whole numbers: 8.025 has no exact fraction in a computer. */
export const rate = (runs, balls) => {
  if (!balls) return 0;
  const top = 1200 * runs + balls;
  return ((top - (top % (2 * balls))) / (2 * balls)) / 100;
};
const TEXT = {
  bowled: (b) => `b ${b}`, lbw: (b) => `lbw b ${b}`, 'hit wicket': (b) => `hit wicket b ${b}`,
  caught: (b, f) => (f === b ? `c & b ${b}` : `c ${f} b ${b}`), stumped: (b, f) => `st ${f} b ${b}`, 'run out': (_b, f) => `run out (${f})`,
};

export function scorebook(teams, deliveries, overs, loop = 1) {
  const sides = loop % 2 ? [0, 1] : [1, 0];
  const cards = [];
  let at = 0;
  for (const [n, side] of sides.entries()) {
    if (n === 1 && !cards[0]?.ended) break;
    const batting = teams[side];
    const bowling = teams[1 - side];
    const target = n ? cards[0].runs + 1 : null;
    const rows = [];
    let facing = 0;
    let other = 1;
    let came = 2;
    let bowler = null;
    let over = 1;
    let ended = false;
    while (at < deliveries.length && !ended) {
      const d = deliveries[at];
      at += 1;
      const inOver = rows.filter((r) => r.over === over);
      if (!inOver.length) bowler = bowling.players.find((p) => p.id === d.bowlerId);
      const legal = d.kind === 'legal';
      const run = (d.batRuns ?? 0) + (d.byes ?? 0) + (d.legByes ?? 0) + (d.wideRuns ?? 0);
      const row = {
        over, legal, kind: d.kind, bowler, facing, other, bat: d.batRuns ?? 0, byes: d.byes ?? 0, legByes: d.legByes ?? 0,
        wides: d.kind === 'wide' ? 1 + (d.wideRuns ?? 0) : 0, noBalls: d.kind === 'noball' ? 1 : 0, label: `${over - 1}.${count(inOver, (r) => r.legal) + 1}`,
      };
      const before = rows.at(-1);
      row.free = Boolean(before && (before.kind === 'noball' || (before.kind === 'wide' && before.free)));
      row.runs = row.bat + row.byes + row.legByes + row.wides + row.noBalls;
      row.charged = row.bat + row.wides + row.noBalls;
      rows.push(row);
      if (run % 2) [facing, other] = [other, facing];
      if (d.wicket) {
        const out = d.wicket.type === 'run out' && d.wicket.out === 'nonStriker' ? row.other : row.facing;
        row.wicket = { type: d.wicket.type, out, text: TEXT[d.wicket.type](bowler.name, d.wicket.fielder) };
        if (count(rows, (r) => r.wicket) < 10) {
          if (facing === out) facing = came; else other = came;
          came += 1;
        }
      }
      const total = sum(rows, (r) => r.runs);
      row.total = total;
      const sixLegal = count(rows, (r) => r.over === over && r.legal) === 6;
      ended = count(rows, (r) => r.wicket) === 10 || count(rows, (r) => r.legal) === overs * 6 || (target !== null && total >= target);
      if (sixLegal) { [facing, other] = [other, facing]; over += 1; }
      row.after = [facing, other];
    }
    cards.push(card({ rows, batting, bowling, target, ended, overs, n: n + 1 }));
  }
  const [one, two] = cards;
  let result = null;
  if (two?.ended) {
    const by = (k, word) => `won by ${k} ${word}${k === 1 ? '' : 's'}`;
    if (two.runs > one.runs) result = { winnerId: two.team, text: `${two.name} ${by(10 - two.wickets, 'wicket')}` };
    else if (two.runs < one.runs) result = { winnerId: one.team, text: `${one.name} ${by(one.runs - two.runs, 'run')}` };
    else result = { winnerId: null, text: 'Match tied' };
  }
  return { cards, result };
}

function card({ rows, batting, bowling, target, ended, overs, n }) {
  const legalBalls = count(rows, (r) => r.legal);
  const runs = sum(rows, (r) => r.runs);
  const wickets = count(rows, (r) => r.wicket);
  const last = rows.at(-1);
  const used = Math.max(2, ...rows.flatMap((r) => [...(r.after ?? []), r.facing, r.other].map((i) => i + 1)));
  const batters = batting.players.slice(0, used).map((p, i) => {
    const mine = rows.filter((r) => r.facing === i);
    const out = rows.find((r) => r.wicket?.out === i);
    return {
      id: p.id, name: p.name, runs: sum(mine, (r) => r.bat), balls: count(mine, (r) => r.kind !== 'wide'),
      fours: count(mine, (r) => r.bat === 4), sixes: count(mine, (r) => r.bat === 6), out: Boolean(out), dismissal: out?.wicket.text ?? null,
    };
  });
  const names = [...new Set(rows.map((r) => r.bowler))];
  const overNos = [...new Set(rows.map((r) => r.over))];
  const complete = (o) => count(rows, (r) => r.over === o && r.legal) === 6;
  const bowlers = names.map((p) => {
    const mine = rows.filter((r) => r.bowler === p);
    const conceded = sum(mine, (r) => r.charged);
    const balls = count(mine, (r) => r.legal);
    return {
      id: p.id, name: p.name, balls, runs: conceded, economy: rate(conceded, balls),
      wickets: count(mine, (r) => r.wicket && r.wicket.type !== 'run out'),
      maidens: count(overNos, (o) => complete(o) && rows.find((r) => r.over === o).bowler === p && !sum(rows.filter((r) => r.over === o), (r) => r.charged)),
      dots: count(mine, (r) => r.legal && !r.charged), wides: sum(mine, (r) => r.wides), noBalls: sum(mine, (r) => r.noBalls),
    };
  });
  const closed = overNos.filter((o) => complete(o) || (ended && o === last.over));
  const falls = rows.map((r, i) => ({ ...r, i })).filter((r) => r.wicket);
  // A stand runs from just after one wicket to the ball of the next.
  const cuts = [-1, ...falls.map((f) => f.i)];
  const stands = cuts.map((from, k) => rows.slice(from + 1, (cuts[k + 1] ?? rows.length - 1) + 1)).map((part) => ({ runs: sum(part, (r) => r.runs), balls: count(part, (r) => r.kind !== 'wide') }));
  const need = target === null ? null : Math.max(0, target - runs);
  const left = overs * 6 - legalBalls;
  return {
    n, team: batting.id, name: batting.name, bowlingTeam: bowling.id, runs, wickets, legalBalls, ended, target, required: need, ballsLeft: left,
    overs: oversText(legalBalls), runRate: rate(runs, legalBalls), requiredRate: need === null || !left ? null : rate(need, left),
    extras: { wides: sum(rows, (r) => r.wides), noBalls: sum(rows, (r) => r.noBalls), byes: sum(rows, (r) => r.byes), legByes: sum(rows, (r) => r.legByes) },
    batters, bowlers,
    perOver: closed.map((o) => ({ over: o, runs: sum(rows.filter((r) => r.over === o), (r) => r.runs), wickets: count(rows, (r) => r.over === o && r.wicket), bowler: rows.find((r) => r.over === o).bowler.name, total: rows.findLast((r) => r.over === o).total })),
    fallOfWickets: falls.map((f, k) => ({ wicket: k + 1, runs: f.total, overs: oversText(count(rows.slice(0, f.i + 1), (r) => r.legal)), player: batting.players[f.wicket.out].name })),
    brokenStands: stands.slice(0, falls.length), lastStand: wickets < 10 ? stands.at(-1) : null,
    crease: last ? last.after.map((i) => batting.players[i].id) : [batting.players[0].id, batting.players[1].id],
    labels: rows.map((r) => (r.free ? `${r.label} free` : r.label)), rows,
  };
}

/** The engine's own answer, in the scorebook's shape. */
export function fromEngine(state, balls) {
  return {
    result: state.result,
    cards: state.innings.filter((i) => i.ended || i.legalBalls || balls.some((b) => b.innings === i.number)).map((i) => {
      const c = publicInnings(state, i);
      const mine = balls.filter((b) => b.innings === i.number);
      const bare = ({ runs, balls: b }) => ({ runs, balls: b });
      return {
        n: i.number, team: c.teamId, name: c.team, bowlingTeam: i.bowlingId, runs: c.runs, wickets: c.wickets, legalBalls: c.legalBalls, ended: c.ended, target: c.target,
        required: c.required, ballsLeft: c.ballsLeft, overs: mine.at(-1).score.overs, runRate: c.runRate, requiredRate: c.requiredRate,
        extras: c.extras, batters: c.batters, bowlers: c.bowlers, perOver: c.overs, fallOfWickets: c.fallOfWickets,
        brokenStands: c.partnerships.filter((p) => !p.unbroken).map(bare), lastStand: c.wickets < 10 ? bare(c.partnerships.find((p) => p.unbroken) ?? c.partnership) : null,
        crease: c.wickets === 10 ? null : [mine.at(-1).crease.strikerId, mine.at(-1).crease.nonStrikerId], labels: mine.map((b) => (b.freeHit ? `${b.label} free` : b.label)),
      };
    }),
  };
}

/** Fails unless the engine's state and the scorebook agree on every figure. */
export function agree(state, deliveries, balls, overs, loop, teams = DEMO_TEAMS) {
  const book = scorebook(teams, deliveries, overs, loop);
  book.cards = book.cards.filter((c) => c.rows.length); // no card until a ball is bowled
  for (const c of book.cards) { delete c.rows; if (c.wickets === 10) c.crease = null; }
  expect(fromEngine(state, balls)).toEqual(book);
}
