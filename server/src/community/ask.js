import { ballsLeft, build, oversBowled } from '../../../shared/community/engine.js';
import { howOut, resultText, tossText } from '../../../shared/community/words.js';
import { SECTORS, totals } from '../../../shared/community/wheel.js';
import { publicEvent, setupOf } from './service.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const key = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const REFUSAL = 'I can’t answer that from this match’s data. Try the score, a player, a bowler, the last wicket, extras or a partnership.';

/** Answers from the stored match only. Code finds every figure; nothing is guessed. */
export class CommunityAsk {
  constructor({ service }) { this.service = service; }

  async answer(m, question) {
    const s = build(setupOf(m), (await this.service.events(m._id)).map(publicEvent));
    const text = this.#find(m, s, key(question));
    return { answer: text ?? REFUSAL, answered: Boolean(text), asOf: s.innings.at(-1)?.score ?? null };
  }

  #find(m, s, q) {
    const has = (re) => re.test(q);
    const team = (id) => m.teams.find((t) => t.id === id).name;
    const name = (id) => s.people[id]?.name;
    if (has(/\b(overs?|rules?)\b.*\b(match|innings|side|limit|long)\b|how many overs|how long/)) return `${plural(m.overs, 'over')} an innings, ${s.size} a side.`;
    if (has(/\btoss\b/)) return m.toss?.status === 'skipped' ? 'There was no toss for this match.' : `${tossText(m.toss, m.teams) ?? 'The toss hasn’t been recorded yet'}.`;
    const inn = s.innings.at(-1);
    if (!inn) return 'The match hasn’t started, so there is nothing to report yet.';
    const { batters, bowlers } = { batters: s.innings.flatMap((i) => i.batters.map((b) => ({ ...b, inn: i }))), bowlers: s.innings.flatMap((i) => i.bowlers.map((b) => ({ ...b, inn: i }))) };

    // A player who is named, unless two share the name that was used
    const words = new Set(q.split(/[^\p{L}\p{N}]+/u));
    const named = Object.values(s.people).filter((p) => q.includes(key(p.name)) || key(p.name).split(' ').some((w) => w.length > 2 && words.has(w)));
    if (named.length === 1) {
      const [p] = named;
      const bat = batters.find((b) => b.id === p.id);
      const bowl = bowlers.find((b) => b.id === p.id);
      const batText = bat && `${p.name} ${bat.status === 'batting' && !bat.inn.ended ? 'is' : bat.out ? 'made' : 'finished on'} ${bat.runs}${bat.out ? '' : ' not out'} from ${plural(bat.balls, 'ball')}, with ${plural(bat.fours, 'four')} and ${plural(bat.sixes, 'six').replace('sixs', 'sixes')}${bat.out ? ` (${howOut(bat.out, s.people)})` : ''}.`;
      const bowlText = bowl && `${p.name} has ${bowl.wickets} for ${bowl.runs} from ${bowl.overs} overs.`;
      if (has(/bowl|wicket|econom|concede/) && bowlText) return bowlText;
      if (has(/where|wagon|direction|side/) && bat) {
        const t = totals(s.feed, { batter: p.id });
        const best = t.sectors.map((x, i) => ({ ...x, i })).sort((a, b) => b.runs - a.runs)[0];
        return t.known ? `Most of ${p.name}’s runs went towards ${SECTORS[best.i].toLowerCase()}: ${best.runs}. ${t.known} of ${t.all} runs have a direction recorded.` : `No directions were recorded for ${p.name}’s runs.`;
      }
      return [batText, bowlText].filter(Boolean).join(' ') || `${p.name} hasn’t batted or bowled yet.`;
    }
    if (named.length > 1) return `More than one player fits: ${named.map((p) => p.name).join(', ')}. Use the full name.`;

    if (has(/who (won|wins|is winning)|result|winner/)) return s.result ? `${resultText(s.result, m.teams)}.` : `It isn’t over yet. ${this.#score(m, s)}`;
    if (has(/top scor|most runs|best bat|highest score/)) {
      const top = [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
      return `${name(top.id)} of ${team(top.inn.batting)} has the most runs: ${top.runs} from ${plural(top.balls, 'ball')}.`;
    }
    if (has(/most wickets|best bowl|top bowl|leading wicket/)) {
      const top = [...bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
      return top?.wickets ? `${name(top.id)} of ${team(top.inn.bowling)} has the best figures: ${top.wickets} for ${top.runs} from ${top.overs} overs.` : 'Nobody has taken a wicket yet.';
    }
    if (has(/last (wicket|out)|who (got|is|was) out|last dismissal/)) {
      const last = s.feed.findLast((b) => b.wicket || (b.type === 'out' && b.how !== 'retired hurt'));
      const id = last?.wicket?.player ?? last?.player;
      return last ? `${name(id)}, ${howOut(batters.find((b) => b.id === id)?.out, s.people)}, at ${last.score.runs}/${last.score.wickets}.` : 'No wicket has fallen yet.';
    }
    if (has(/target|need|chas|required/)) {
      if (!s.target) return 'There is no target yet: the first innings is still going.';
      if (s.status === 'done') return `The target was ${s.target}. ${resultText(s.result, m.teams)}.`;
      if (inn.n === 1) return `${team(inn.bowling)} need ${s.target} to win.`;
      const [runs, balls] = [s.target - inn.runs, ballsLeft(s)];
      return `${team(inn.batting)} need ${plural(runs, 'run')} from ${plural(balls, 'ball')}, at ${((runs * 6) / balls).toFixed(2)} an over.`;
    }
    if (has(/run rate/)) return oversBowled(inn) ? `${team(inn.batting)} are scoring at ${(inn.runs / oversBowled(inn)).toFixed(2)} an over.` : 'No ball has counted yet.';
    if (has(/extras?|wides?|no.?balls?|byes?|penalt/)) {
      const x = inn.extras;
      return `${team(inn.batting)} have ${Object.values(x).reduce((a, b) => a + b, 0)} extras: ${plural(x.wides, 'wide')}, ${plural(x.noBalls, 'no-ball')}, ${plural(x.byes, 'bye')}, ${plural(x.legByes, 'leg bye')} and ${plural(x.penalties, 'penalty run')}.`;
    }
    if (has(/partnership|stand/)) {
      const all = s.innings.flatMap((i) => [...i.stands, i.stand].filter(Boolean));
      if (has(/best|highest|biggest/) && all.length) { const t = all.sort((a, b) => b.runs - a.runs)[0]; return `The best stand is ${t.runs} from ${plural(t.balls, 'ball')}, by ${t.batters.map(name).join(' and ')}.`; }
      return inn.stand ? `${inn.stand.batters.map(name).join(' and ')} have added ${inn.stand.runs} from ${plural(inn.stand.balls, 'ball')}.` : 'There is no stand in progress.';
    }
    if (has(/best over|expensive over|most runs in an over/)) {
      const o = s.innings.flatMap((i) => i.overs.map((x) => ({ ...x, inn: i }))).sort((a, b) => b.runs - a.runs)[0];
      return o ? `Over ${o.n} of ${team(o.inn.batting)}’s innings, bowled by ${o.bowlers.map(name).join(' and ')}: ${plural(o.runs, 'run')}.` : null;
    }
    if (has(/how many (fours|sixes|boundaries)|\b(fours|sixes|boundaries)\b/)) {
      const [f, x] = [batters.reduce((n, b) => n + b.fours, 0), batters.reduce((n, b) => n + b.sixes, 0)];
      return `${plural(f, 'four')} and ${x} ${x === 1 ? 'six' : 'sixes'} in the match so far.`;
    }
    if (has(/(who|batter|batsm).*(batting|crease|strike|facing)|at the crease/) && !inn.ended) return `${[inn.facing, inn.other].filter(Boolean).map((id) => { const b = inn.batters.find((r) => r.id === id); return `${name(id)} (${b.runs} from ${b.balls})`; }).join(' and ')} are batting.`;
    if (has(/who.*bowling|bowler/) && inn.bowler) { const b = inn.bowlers.find((x) => x.id === inn.bowler); return `${name(b.id)} is bowling: ${b.wickets} for ${b.runs} from ${b.overs} overs.`; }
    if (has(/score|how many runs|total|wickets/)) return this.#score(m, s);
    return null;
  }

  #score(m, s) {
    return `${s.innings.map((i) => `${m.teams.find((t) => t.id === i.batting).name} ${i.score.runs}/${i.score.wickets} (${i.score.overs} overs)`).join(', ')}.`;
  }
}
