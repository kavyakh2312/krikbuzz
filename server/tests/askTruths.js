import { applyDelivery, createMatchState } from '../src/modules/cricket/engine.js';
import { generateDelivery } from '../src/modules/cricket/generator.js';
import { DEMO_TEAMS } from '../src/modules/cricket/teams.js';

const seeded = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

/** A simulated match stopped in the middle of the second innings, with every ball. */
export function playChase(seed) {
  const random = seeded(seed);
  let state = createMatchState(DEMO_TEAMS);
  const balls = [];
  while (state.current === 1 || state.innings[1].legalBalls < 64 || !state.innings[1].over.started || !state.innings[1].partnership.runs) {
    const r = applyDelivery(state, generateDelivery(state, random));
    state = r.state;
    balls.push(r.ball);
    if (state.result) return playChase(seed + 1);
  }
  return { balls, match: { _id: 'eval', seq: balls.length, state } };
}

export function fill(question, state) {
  const played = new Set(state.innings.flatMap((i) => [...i.batters, ...i.bowlers].map((p) => p.id)));
  const name = { $bat: state.innings[0].batters[1].name, $bowl: state.innings[1].bowlers[0].name, $in: state.teams.flatMap((t) => t.players).find((p) => !played.has(p.id))?.name ?? state.innings[0].batters[0].name };
  return question.replace(/\$(bat|bowl|in)\b/g, (k) => name[k]);
}

/** What the answers must contain, worked out from the balls alone and never from the match state. */
export function truths(balls) {
  const by = (rows, key, value) => { const m = new Map(); for (const b of rows) m.set(key(b), (m.get(key(b)) ?? 0) + value(b)); return m; };
  const sum = (rows, f) => rows.reduce((n, b) => n + f(b), 0);
  const top = (m) => { const best = Math.max(...m.values()); return [...m].filter(([, v]) => v === best).map(([k]) => k).concat(String(best)); };
  const inn = [1, 2].map((n) => balls.filter((b) => b.innings === n));
  const legal = (rows) => rows.filter((b) => b.kind === 'legal').length;
  const total = (rows) => `${sum(rows, (b) => b.runs)}/${rows.filter((b) => b.wicket).length}`;
  const [first, second] = inn;
  const need = sum(first, (b) => b.runs) + 1 - sum(second, (b) => b.runs);
  const left = 120 - legal(second);
  const round = (x) => String(Math.round(x * 100) / 100);
  const wicket = balls.filter((b) => b.wicket).at(-1).wicket;
  const since = second.slice(second.findLastIndex((b) => b.wicket) + 1);
  const wickets = by(balls.filter((b) => b.wicket && b.wicket.type !== 'run out'), (b) => b.bowler.name, () => 1);
  const most = Math.max(...wickets.values());
  return {
    top_scorer: top(by(balls, (b) => b.batter.name, (b) => b.batRuns)),
    top_wicket_taker: [...wickets].filter(([, n]) => n === most).map(([name]) => name).concat(String(most)),
    score: [total(second)], first_innings: [total(first)], totals: [total(first), total(second)],
    run_rate: [round((sum(second, (b) => b.runs) * 6) / legal(second))], required_rate: [round((need * 6) / left), `${need} run`, `${left} ball`], target: [`${need} run`, `${left} ball`],
    last_wicket: [wicket.player, String(wicket.runs)], last_ball: [balls.at(-1).label, balls.at(-1).bowler.name], recent_balls: balls.slice(-6).map((b) => b.label),
    partnership: [`${sum(since, (b) => b.runs)} run`],
    boundaries: [`${balls.filter((b) => b.boundary === 4).length} four`, `${balls.filter((b) => b.boundary === 6).length} six`],
    at_crease: [balls.at(-1).batters[0].name], current_bowler: [balls.at(-1).bowler.name],
  };
}
