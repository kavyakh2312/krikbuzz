/*
 * A second scorer for friendly matches, written from docs/community-scoring.md and sharing
 * no code with the engine. It writes one row for each ball and adds the rows up at the end.
 * Rules it leaves out (an over that runs on, replaced players, last batter alone) have
 * worked examples of their own in community-engine.test.js.
 */

const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
const NOT_THE_BOWLERS = ['run out', 'obstructing', 'hit twice', 'retired out', 'retired hurt', 'timed out'];

export function ledger(setup, events) {
  const size = setup.teams[0].players.length;
  const allOutAt = Math.min(setup.rules.wickets ?? Infinity, size - 1);
  const books = [];
  const early = { a: 0, b: 0 }; // penalty runs for a side that hasn't batted yet
  const runsOf = (b) => sum(b.rows, (r) => r.bat + r.wides + r.noBalls + r.byes + r.legByes) + b.penalties;
  const wicketsOf = (b) => b.falls.length;
  const target = () => (books[0]?.closed ? runsOf(books[0]) + 1 : null);

  const canCome = (b) => size - [...b.people.values()].filter((p) => ['batting', 'out'].includes(p)).length;
  const leave = (b, id, how, credit) => {
    b.stands.push({ runs: sum(b.rows.slice(b.standFrom), (r) => r.bat + r.wides + r.noBalls + r.byes + r.legByes), balls: b.rows.slice(b.standFrom).filter((r) => r.faced).length });
    b.people.set(id, how === 'retired hurt' ? 'hurt' : how === 'retired out' ? 'retired' : 'out');
    if (how !== 'retired hurt') {
      b.falls.push([id, runsOf(b), overText(b)]);
      if (credit) b.credits.push(credit);
    }
    if (wicketsOf(b) >= allOutAt || !canCome(b)) b.closed = 'all out';
  };
  const overText = (b) => { const o = b.overs.at(-1); return o.ended ? `${b.overs.length}.0` : `${b.overs.length - 1}.${o.valid}`; };
  const endOver = (b) => { b.overs.at(-1).ended = true; b.seats.reverse(); if (b.overs.length === setup.overs) b.closed ??= 'overs'; };

  for (const e of events) {
    const b = books.at(-1);
    if (e.type === 'start') {
      const side = books.length ? 'b' : 'a';
      books.push({ side, rows: [], penalties: early[side], falls: [], credits: [], stands: [], standFrom: 0, people: new Map(e.openers.map((id) => [id, 'batting'])), seats: [...e.openers], overs: [{ by: e.bowler, valid: 0 }], free: false, closed: null });
    } else if (e.type === 'penalty') {
      const theirs = books.findLast((x) => x.side === e.to);
      if (theirs) theirs.penalties += 5; else early[e.to] += 5;
    } else if (e.type === 'bowler') b.overs.push({ by: e.player, valid: 0 });
    else if (e.type === 'batter') { b.seats[b.seats.indexOf(null)] = e.player; b.people.set(e.player, 'batting'); b.standFrom = b.rows.length; } else if (e.type === 'over') endOver(b);
    else if (e.type === 'out') { b.seats[b.seats.indexOf(e.player)] = null; leave(b, e.player, e.how); } else if (e.type === 'ball') {
      if (b.overs.at(-1).ended) b.overs.push({ by: e.bowler, valid: 0 }); // the ball itself may name the new bowler
      const row = { over: b.overs.length, by: b.overs.at(-1).by, facing: b.seats[0], bat: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, four: 0, six: 0, faced: false };
      b.rows.push(row);
      if (e.kind === 'dead') continue;
      const { ran = 0, short = 0, boundary = 0, off = null, wicket = null } = e;
      const crossed = e.crossed ? 1 : 0;
      const caughtOut = wicket && !['run out', 'obstructing'].includes(wicket.type); // no runs count with these
      const rope = boundary && !e.overthrow && !caughtOut;
      const completed = caughtOut ? 0 : ran - short;
      let runs = caughtOut ? 0 : completed;
      if (rope) runs = Math.max(boundary, ran + crossed);
      else if (boundary && !caughtOut) runs = 4 + completed + crossed;
      let fell = wicket;
      let hit = rope ? boundary : 0;
      const penalty = e.kind === 'valid' ? 0 : 1;
      if (books.length === 2) {
        // The match is over the moment the winning run is made; only a boundary counts in full.
        const need = target() - (runsOf(b) + penalty);
        if (need <= 0) { runs = 0; fell = null; hit = 0; } else if (completed >= need) { runs = need; fell = null; hit = 0; }
      }
      if (e.kind === 'wide') row.wides = 1 + runs;
      else {
        row.faced = true;
        row.noBalls = penalty;
        row[{ bat: 'bat', body: 'legByes' }[off] ?? 'byes'] = runs;
        if (off === 'bat' && hit) row[hit === 6 ? 'six' : 'four'] = 1;
      }
      b.free = Boolean(setup.rules.freeHit) && (e.kind === 'noball' || (b.free && e.kind === 'wide'));
      if (e.kind === 'valid') b.overs.at(-1).valid += 1;
      const changedEnds = !rope && !caughtOut && (ran + crossed) % 2 === 1;
      if (fell) {
        const [facing, other] = b.seats;
        const stays = fell.out === facing ? other : facing;
        const [first, second] = changedEnds ? [other, facing] : [facing, other];
        if (caughtOut) b.seats = [null, stays];
        else if (fell.type === 'run out') b.seats = fell.end === 'striker' ? [null, stays] : [stays, null];
        else b.seats = first === fell.out ? [null, second] : [first, null];
        leave(b, fell.out, fell.type, NOT_THE_BOWLERS.includes(fell.type) ? null : row.by);
      } else if (changedEnds) b.seats.reverse();
      if (e.kind === 'valid' && b.overs.at(-1).valid === 6) endOver(b);
    }
    if (books.length === 2 && runsOf(books[1]) >= target()) books[1].closed = 'target';
  }

  const [one, two] = books;
  let result = null;
  if (two?.closed) {
    const [x, y] = [runsOf(one), runsOf(two)];
    result = y > x ? { kind: 'wickets', winner: 'b', margin: Math.max(1, allOutAt - wicketsOf(two)) } : x > y ? { kind: 'runs', winner: 'a', margin: x - y } : { kind: 'tie' };
  }
  return {
    result, target: target(),
    innings: books.map((b) => ({
      runs: runsOf(b), wickets: wicketsOf(b), overs: overText(b), ended: b.closed,
      extras: { wides: sum(b.rows, (r) => r.wides), noBalls: sum(b.rows, (r) => r.noBalls), byes: sum(b.rows, (r) => r.byes), legByes: sum(b.rows, (r) => r.legByes), penalties: b.penalties },
      batters: Object.fromEntries([...b.people].map(([id, status]) => {
        const mine = b.rows.filter((r) => r.facing === id);
        return [id, [status, sum(mine, (r) => r.bat), mine.filter((r) => r.faced).length, sum(mine, (r) => r.four), sum(mine, (r) => r.six)]];
      })),
      bowlers: Object.fromEntries([...new Set(b.rows.map((r) => r.by))].map((id) => {
        const mine = b.rows.filter((r) => r.by === id);
        const charge = (rows) => sum(rows, (r) => r.bat + r.wides + r.noBalls);
        const whole = b.overs.map((o, i) => ({ ...o, n: i + 1 })).filter((o) => o.by === id && o.ended);
        const loose = b.overs.at(-1).by === id && !b.overs.at(-1).ended ? b.overs.at(-1).valid : 0;
        return [id, [`${whole.length}.${loose}`, whole.filter((o) => !charge(b.rows.filter((r) => r.over === o.n))).length, charge(mine), b.credits.filter((c) => c === id).length, sum(mine, (r) => r.wides), sum(mine, (r) => r.noBalls)]];
      })),
      falls: b.falls, stands: b.stands, seats: b.closed ? null : b.seats,
    })),
  };
}

export function fromEngine(s) {
  return {
    result: s.result, target: s.target,
    innings: s.innings.map((i) => ({
      runs: i.runs, wickets: i.wickets, overs: i.score.overs, ended: i.ended, extras: i.extras,
      batters: Object.fromEntries(i.batters.map((b) => [b.id, [b.status, b.runs, b.balls, b.fours, b.sixes]])),
      bowlers: Object.fromEntries(i.bowlers.filter((b) => i.overs.some((o) => o.bowlers.includes(b.id) && o.balls)).map((b) => [b.id, [b.overs, b.maidens, b.runs, b.wickets, b.wides, b.noBalls]])),
      falls: i.fow.map((f) => [f.player, f.runs, f.overs]), stands: i.stands.filter((x) => x.broken).map(({ runs, balls }) => ({ runs, balls })), seats: i.ended ? null : [i.facing, i.other],
    })),
  };
}
