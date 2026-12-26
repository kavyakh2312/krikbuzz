import { describe, expect, it } from 'vitest';
import { build, waysOut } from '../../../shared/community/engine.js';
import { setup as makeSetup } from '../community.js';
import { fromEngine, ledger } from '../ledger.js';

function dice(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

function randomMatch(seed, onEvent) {
  const r = dice(seed * 7919);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const setup = makeSetup(pick([2, 3, 5, 8, 11]), { overs: pick([1, 2, 3, 6]), rules: { freeHit: r() < 0.4, consecutive: r() < 0.2, ...(r() < 0.1 && { wickets: 1 }) } });
  const events = [];
  let s = build(setup, events);
  const add = (e) => { events.push({ at: 0, ...e, seq: events.length + 1 }); s = build(setup, events); onEvent?.(setup, events, s); };
  const ids = (t) => setup.teams.find((x) => x.id === t).players.map((p) => p.id);
  for (let guard = 0; guard < 900 && s.status !== 'done'; guard += 1) {
    const inn = s.innings.at(-1);
    if (s.needs === 'start') { const side = inn ? 'b' : 'a'; add({ type: 'start', openers: ids(side).slice(0, 2), bowler: ids(inn ? 'a' : 'b')[0] }); continue; }
    if (s.needs === 'batter') { add({ type: 'batter', player: pick(s.waiting).id, agreed: true }); continue; }
    if (s.needs === 'bowler') { add({ type: 'bowler', player: pick(s.bowling.filter((b) => !b.barred)).id }); continue; }
    if (r() < 0.03) { add({ type: 'penalty', to: pick(['a', 'b']) }); continue; }
    if (r() < 0.03) { add({ type: 'out', how: pick(['retired hurt', 'retired out', 'run out']), player: inn.other }); continue; }
    if (r() < 0.05 && inn.current?.valid === 5) { add({ type: 'over', how: 'end' }); continue; }
    const kind = pick(['valid', 'valid', 'valid', 'valid', 'valid', 'wide', 'noball', 'dead']);
    const e = { type: 'ball', kind, striker: inn.facing, other: inn.other, bowler: inn.bowler };
    if (kind !== 'dead') {
      if (kind !== 'wide') e.off = pick(['bat', 'bat', 'bat', 'body', 'none']);
      e.ran = pick([0, 0, 0, 1, 1, 2, 3, 5]);
      if (e.ran && r() < 0.2) e.short = 1;
      if (r() < 0.15) e.crossed = true;
      if (r() < 0.25) { e.boundary = e.off === 'bat' && r() < 0.4 ? 6 : 4; if (e.boundary === 4 && r() < 0.4) e.overthrow = true; }
      if (r() < 0.2) {
        const type = pick(waysOut(kind, inn.freeHit));
        const either = ['run out', 'obstructing'].includes(type);
        e.wicket = { type, out: either && r() < 0.5 ? inn.other : inn.facing, end: pick(['striker', 'bowler']), by: [] };
        if (either) { delete e.boundary; delete e.overthrow; }
        if (type === 'caught') e.off = 'bat';
        if (type === 'lbw' && e.off === 'bat') { e.off = 'body'; if (e.boundary === 6) delete e.boundary; }
      }
    }
    add(e);
  }
  return { setup, events, state: s };
}

describe('the friendly-match engine and an independent ledger agree on every figure', () => {
  it('at the end of 1,500 matches, with every way to be out and every way to finish', () => {
    const seen = new Set();
    for (let seed = 1; seed <= 1500; seed += 1) {
      const { setup, events, state } = randomMatch(seed);
      expect(state.status).toBe('done');
      expect(fromEngine(state), `match ${seed}`).toEqual(ledger(setup, events));
      state.feed.forEach((b) => b.wicket && seen.add(`${b.kind} ${b.wicket.type}`));
      seen.add(state.result.kind);
    }
    for (const kind of ['valid', 'wide', 'noball']) for (const way of waysOut(kind)) expect(seen).toContain(`${kind} ${way}`);
    for (const end of ['wickets', 'runs', 'tie']) expect(seen).toContain(end);
  }, 90_000);

  it('after every single event of 60 matches, so nothing is wrong and then put right', () => {
    let events = 0;
    for (let seed = 2001; seed <= 2060; seed += 1) {
      randomMatch(seed, (setup, list, state) => { events += 1; expect(fromEngine(state), `match ${seed}, event ${list.length}`).toEqual(ledger(setup, list)); });
    }
    expect(events).toBeGreaterThan(1500);
  });
});

describe('corrections', () => {
  const strip = (s) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'revised' ? undefined : v)));
  const outcome = (setup, events) => { try { return strip(build(setup, events)); } catch (e) { return [e.code, e.seq]; } };

  it('any ball changed, taken out or put back gives what scoring it right the first time would have', () => {
    const r = dice(4242);
    let same = 0;
    let refused = 0;
    for (let seed = 3001; seed <= 3250; seed += 1) {
      const { setup, events } = randomMatch(seed);
      const balls = events.filter((e) => e.type === 'ball');
      const target = balls[Math.floor(r() * balls.length)];
      const next = events.length + 1;
      // Changed to a dot, with nobody out.
      const { wicket, boundary, overthrow, short, crossed, ...rest } = target;
      const dot = { ...rest, kind: 'valid', off: 'bat', ran: 0 };
      const { seq, at, ...asSent } = dot;
      const changed = outcome(setup, [...events, { type: 'revise', seq: next, at: 0, changes: [{ target: target.seq, event: asSent }] }]);
      expect(changed).toEqual(outcome(setup, events.map((e) => (e === target ? dot : e))));
      if (Array.isArray(changed)) refused += 1; else same += 1;
      // Taken out altogether, then put back exactly as it was.
      const gone = { type: 'revise', seq: next, at: 0, changes: [{ target: target.seq, event: null }] };
      expect(outcome(setup, [...events, gone])).toEqual(outcome(setup, events.filter((e) => e !== target)));
      const { seq: _s, at: _a, ...original } = target;
      expect(outcome(setup, [...events, gone, { type: 'revise', seq: next + 1, at: 0, changes: [{ target: target.seq, event: original }] }])).toEqual(outcome(setup, events));
    }
    expect(same).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(20); // and an impossible history is refused both ways
  });
});
