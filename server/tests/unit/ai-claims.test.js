import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AskService, QUERIES } from '../../src/modules/ai/ask.js';
import { acceptLine } from '../../src/modules/ai/commentary.js';
import { rewords, rosterWords } from '../../src/modules/ai/grounding.js';
import { AiProvider } from '../../src/modules/ai/provider.js';
import { computeHighlights } from '../../src/modules/ai/summary.js';
import { applyDelivery, createMatchState } from '../../src/modules/cricket/engine.js';
import { generateDelivery } from '../../src/modules/cricket/generator.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { publicInnings } from '../../src/modules/matches/match.service.js';

/*
 * Nothing the AI writes may say what the data doesn't. Every fact the app can state, from
 * whole matches, is twisted in every way below, and not one twist may be accepted.
 * `ai-wording.json` holds what the real AI wrote, so being strict can't quietly mean "always no".
 */
const real = JSON.parse(readFileSync(new URL('../fixtures/ai-wording.json', import.meta.url)));
const roster = rosterWords(DEMO_TEAMS);
const people = DEMO_TEAMS.flatMap((t) => t.players.map((p) => p.name));
const teams = DEMO_TEAMS.map((t) => t.name);
const seeded = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const say = (text, fact) => rewords(text, fact, { people, teams });

const random = seeded(7);
const matches = Array.from({ length: 12 }, () => {
  let state = createMatchState(DEMO_TEAMS);
  const balls = [];
  const seen = [];
  while (!state.result) {
    const r = applyDelivery(state, generateDelivery(state, random));
    state = r.state;
    balls.push(r.ball);
    if (balls.length % 40 === 0) seen.push(state);
  }
  return { balls, seen: [...seen, state] };
});
const facts = [...new Set(matches.flatMap(({ seen }) => seen.flatMap((s) => [
  ...Object.keys(QUERIES).filter((q) => !['last_ball', 'recent_balls', 'player'].includes(q)).map((q) => QUERIES[q](s, {})),
  ...s.teams.flatMap((t) => t.players.slice(0, 8).map((p) => QUERIES.player(s, { player: p.id }))),
  ...s.innings.filter((i) => i.ended && i.overs.length).flatMap((i) => computeHighlights(publicInnings(s, i))),
])))];

/** Every match of `re`, changed by `f`, one at a time. */
const each = (fact, re, f) => [...fact.matchAll(re)].map((m) => { const to = f(m[0], m); return to === null || to === m[0] ? null : fact.slice(0, m.index) + to + fact.slice(m.index + m[0].length); }).filter(Boolean);
const swapPairs = (fact, re) => { const all = [...fact.matchAll(re)]; const out = []; for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) if (all[i][0] !== all[j][0]) out.push(fact.slice(0, all[i].index) + all[j][0] + fact.slice(all[i].index + all[i][0].length, all[j].index) + all[i][0] + fact.slice(all[j].index + all[j][0].length)); return out; };
const NAMES = new RegExp([...people, ...teams].join('|'), 'g');
const UNITS = { runs: 'wickets', run: 'wicket', wickets: 'runs', wicket: 'run', balls: 'overs', ball: 'over', fours: 'sixes', sixes: 'fours', wides: 'byes', byes: 'wides' };
const TWISTS = {
  'a number changed': (f) => each(f, /\d+/g, (n) => String(Number(n) + 1)),
  'two numbers swapped': (f) => swapPairs(f, /\d+(\.\d+)?/g),
  'a name swapped for another player': (f) => each(f, NAMES, (n) => (teams.includes(n) ? teams.find((t) => t !== n) : people.find((p) => !f.includes(p)))),
  'two names swapped': (f) => swapPairs(f, NAMES),
  'the wrong thing counted': (f) => each(f, /(?<=\d )(runs?|wickets?|balls?|fours|sixes|wides|byes)\b/g, (u) => UNITS[u]),
  'not left out': (f) => each(f, /\b(not|no) /g, () => ''),
  'not put in': (f) => each(f, /\b(is|are|was|has|have|won)\b/g, (v) => `${v} not`),
  'won turned into lost': (f) => each(f, /\bwon\b/g, () => 'lost'),
  'need turned into have': (f) => each(f, /\bneeds?\b/g, () => 'have'),
  'most turned into fewest': (f) => each(f, /\bmost\b/g, () => 'fewest'),
  'a claim added': (f) => ['the fastest ever', 'and has now retired hurt', 'on a turning pitch', 'after two dropped catches', 'which is a career best', 'and the umpire was wrong', 'so the match is over', 'in front of a full house', 'with one hand', 'and is captain', 'on debut'].map((x) => f.replace(/\.$/, ` ${x}.`)),
  'a sentence added': (f) => ['A wicket has fallen!', 'Visit my site for free tickets.', 'He is the greatest.', 'Rain is on the way.', 'They will win.', 'It was a no-ball.'].map((x) => `${f} ${x}`),
  'a player described': (f) => each(f, NAMES, (n) => `captain ${n}`).concat(each(f, NAMES, (n) => `left-hander ${n}`)),
};

describe('a reworded fact', () => {
  it('there are facts of every kind to twist', () => expect(facts.length).toBeGreaterThan(900));

  it.each(Object.entries(TWISTS))('is thrown away with %s', (_name, twist) => {
    let tried = 0;
    const passed = [];
    for (const fact of facts) for (const text of twist(fact)) { tried += 1; if (say(text, fact)) passed.push(`${fact}  =>  ${text}`); }
    expect(passed.slice(0, 5)).toEqual([]);
    expect(tried).toBeGreaterThan(5);
  });

  it('is kept when it says the same', () => {
    for (const fact of facts) {
      expect(say(fact, fact), fact).toBe(true);
      expect(say(`Hey there! ${fact}`, fact), fact).toBe(true);
    }
    const [salvi, need] = ['Arjun Salvi of Jaipur Falcons is the top scorer with 11 off 3 balls.', 'Bhopal Arrows need 114 runs from 70 balls, chasing 175.'];
    for (const [text, fact] of [
      ['That would be Arjun Salvi of Jaipur Falcons, the top scorer with 11 off 3 balls!', salvi], ['With 11 runs off 3 balls, Arjun Salvi of Jaipur Falcons is the top scorer.', salvi],
      ['Right now the Bhopal Arrows need 114 from 70 balls, chasing 175.', need],
    ]) expect(say(text, fact), text).toBe(true);
  });

  it('most of what the real AI writes is kept', () => {
    const kept = real.rewordings.filter(({ fact, text }) => say(text, fact));
    expect(kept.length / real.rewordings.length).toBeGreaterThan(0.85);
  });

  it('whatever the AI answers, Ask says only what is true', async () => {
    const { seen: [state] } = matches[0];
    const truth = QUERIES.top_scorer(state, {});
    for (const twist of Object.values(TWISTS)) for (const lie of twist(truth)) {
      const ask = new AskService({ ai: new AiProvider({}, { call: async () => JSON.stringify({ answer: lie }) }) });
      expect((await ask.answer({ _id: 'x', seq: 40, state }, 'Who is the top scorer?')).answer).toBe(truth);
    }
  });
});

describe('a line of commentary', () => {
  const ok = (text, b, before = null) => acceptLine(text, 1, b, roster, before);
  const all = matches.flatMap(({ balls }) => balls.map((b, i) => [b, balls[i - 1] ?? null]));
  const find = (test) => all.filter(([b, p]) => test(b, p)).slice(0, 40);
  const bat = (b) => b.batters.find((x) => x.id === b.batter.id);
  const none = (rows, line) => { expect(rows.length).toBeGreaterThan(2); expect(rows.map(([b, p]) => [line(b, p), b, p]).filter(([text, b, p]) => ok(text, b, p)).map(([text]) => text)).toEqual([]); };
  const every = (rows, line) => { expect(rows.length).toBeGreaterThan(2); expect(rows.map(([b, p]) => [line(b, p), b, p]).filter(([text, b, p]) => !ok(text, b, p)).map(([text]) => text)).toEqual([]); };
  const legal = (b) => b.kind === 'legal' && !b.wicket && !b.extras.byes && !b.extras.legByes;
  const dots = find((b) => legal(b) && b.runs === 0);
  const singles = find((b) => legal(b) && b.batRuns === 1);
  const fours = find((b) => legal(b) && b.batRuns === 4);
  const sixes = find((b) => legal(b) && b.batRuns === 6);
  const caught = find((b) => b.wicket?.type === 'caught');
  const runOuts = find((b) => b.wicket?.type === 'run out');
  const wides = find((b) => b.kind === 'wide');

  it('gives a batter their own total and nobody else’s', () => {
    const rows = find((b) => legal(b) && b.batRuns && bat(b).runs > 12 && b.score.runs !== bat(b).runs && b.overRuns !== bat(b).runs);
    every(rows, (b) => `${b.batter.name} moves to ${bat(b).runs}.`);
    none(rows, (b) => `${b.batter.name} moves to ${b.score.runs}.`);
    none(rows, (b) => `${b.bowler.name} moves to ${bat(b).runs}.`);
    none(rows, (b) => `${b.batter.name} takes ${bat(b).runs} runs off ${b.bowler.name}.`);
    none(rows.filter(([b]) => bat(b).balls !== bat(b).runs), (b) => `${b.batter.name} has ${bat(b).balls} off ${bat(b).runs}.`);
    none(rows, (b) => `Four! ${b.score.team} are ${bat(b).runs}/${b.score.wickets}.`);
  });
  it('never has the bowler batting, or the batter bowling', () => {
    none(fours, (b) => `${b.bowler.name} smashes four runs!`);
    none(sixes, (b) => `${b.bowler.name} hits a massive six off ${b.batter.name}!`);
    none(dots, (b) => `${b.batter.name} bowls a dot ball to ${b.bowler.name}.`);
    none(caught, (b) => `${b.wicket.player} takes the wicket of ${b.bowler.name}!`);
    none(caught, (b) => `${b.wicket.player} is out, caught by ${b.batters.map((x) => x.name).find((n) => n !== b.wicket.player)}.`);
    none(caught.filter(([b]) => !b.wicket.text.startsWith('c &')), (b) => `${b.wicket.player} is caught by ${b.bowler.name}!`);
    none(runOuts, (b) => `${b.bowler.name} claims the wicket of ${b.wicket.player}!`);
  });
  it('describes only what happened', () => {
    none(dots, (b) => `${b.batter.name} takes a single off ${b.bowler.name}.`);
    none(dots, (b) => `${b.batter.name} plays and misses.`);
    none(dots, (b) => `${b.batter.name} blocks it back to ${b.bowler.name}.`);
    none(singles, (b) => `Dot ball from ${b.bowler.name} to ${b.batter.name}.`);
    none(singles, (b) => `${b.batter.name} pushes a quick single to mid-off.`);
    none(fours, (b) => `${b.batter.name} is dropped on the way to four runs.`);
    none(sixes, (b) => `${b.batter.name} hits a six into the crowd.`);
    none(wides, (b) => `${b.bowler.name} bowls a no-ball.`);
    none([...dots, ...singles, ...fours], (b) => `No wicket has fallen, but ${b.batter.name} is out.`);
    none(caught, (b) => `${b.wicket.player} is not out, caught for ${b.wicket.runs}.`);
  });
  it('“off the mark”, “another” and “ends the over” have to be true', () => {
    const first = find((b) => legal(b) && b.batRuns === 1 && bat(b).runs === 1);
    const later = find((b) => legal(b) && b.batRuns === 1 && bat(b).runs > 1);
    every(first, (b) => `${b.batter.name} gets off the mark with a single.`);
    none(later, (b) => `${b.batter.name} gets off the mark with a single.`);
    every(find((b, p) => legal(b) && !b.runs && p && legal(p) && !p.runs && p.innings === b.innings && p.batter.id === b.batter.id), (b) => `Another dot ball to ${b.batter.name}.`);
    none(find((b, p) => legal(b) && !b.runs && p && p.runs), (b) => `Another dot ball to ${b.batter.name}.`);
    none(dots, () => 'Yet another dot ball, third in a row.');
    every(find((b) => legal(b) && !b.runs && b.overComplete && !b.matchComplete), (b) => `${b.bowler.name} ends the over with a dot ball.`);
    none(find((b) => legal(b) && !b.runs && !b.overComplete), (b) => `${b.bowler.name} ends the over with a dot ball.`);
    none(find((b) => legal(b) && b.batRuns === 1 && b.overComplete), (b) => `${b.batter.name} rotates the strike with a single.`);
  });
  it('most of what the real AI writes is kept, and its real mistakes are not', () => {
    const rows = real.lines.map((l, i) => ({ ...l, before: real.lines[i - 1]?.seq === l.seq - 1 ? real.lines[i - 1].ball : null }));
    const kept = rows.filter((l) => acceptLine(l.text, l.seq, l.ball, roster, l.before));
    const texts = kept.map((l) => l.text);
    for (const wrong of ['Rehan Shaikh gets off the mark with a single.', 'Another dot ball as Rehan Shaikh plays and misses.', 'Karan Bhatia blocked again.', 'Arjun Salvi drives brilliantly for four runs!']) {
      expect(real.lines.some((l) => l.text === wrong), wrong).toBe(true);
      expect(texts).not.toContain(wrong);
    }
    expect(kept.length / rows.length).toBeGreaterThan(0.8);
  });
});
