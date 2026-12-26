import { build, oversBowled } from '../../../shared/community/engine.js';
import { howOut, line, withNames } from '../../../shared/community/words.js';
import { setupOf } from './outbox.js';

const FAILED = { status: 'ready', innings: [], feed: [], people: {}, needs: null };

/** The match worked out from its events. The same file the server scores with. */
export function stateOf(match, events) {
  return build(setupOf(match), events) ?? FAILED;
}

export const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
export const nameOf = (state, id) => state.people[id]?.name ?? '';
export const rate = (inn) => { const o = oversBowled(inn); return o ? (inn.runs / o).toFixed(2) : '0.00'; };
export const teamOf = (match, id) => match.teams.find((t) => t.id === id);

// Shared parts of the page show the last word of a name, which suits "Rohan Verma" but not
// "Dev K". A space that doesn't break keeps the whole name together.
const whole = (name) => name.replaceAll(' ', '\u00a0');

/**
 * An entry of the feed in the shape the shared ball mark and the animation already read.
 * `play` holds only what was recorded.
 */
export function toBall(b, state, match, lines = []) {
  const person = (id) => (id ? { id, name: whole(nameOf(state, id)) } : { id: null, name: '' });
  const inn = state.innings[b.innings - 1];
  const w = b.wicket ?? (b.type === 'out' ? { type: b.how, player: b.player, by: b.by, runs: 0, balls: 0 } : null);
  const row = w && inn?.batters.find((x) => x.id === w.player);
  const said = lines.find((l) => l.ball === b.seq);
  const team = inn && teamOf(match, inn.batting);
  const ai = said && !(b.revised > said.seen) && !(b.shot?.seq > said.seen);
  const fielding = Object.values(state.people).filter((p) => p.team === inn?.bowling && !p.gone);
  return {
    ...b, loop: 1, ts: b.at, label: b.label ?? '', kind: b.kind === 'valid' ? 'legal' : b.kind ?? 'event', source: b,
    runs: b.runs ?? 0, batRuns: b.batRuns ?? 0, boundary: b.off === 'bat' ? b.boundary : 0, extras: b.extras ?? { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batter: person(b.striker ?? b.player), bowler: person(b.bowler), nonStriker: person(b.other),
    wicket: w && { type: w.type, by: w.by, end: w.end, playerId: w.player, player: nameOf(state, w.player), runs: w.runs || row?.runs || 0, balls: w.balls || row?.balls || 0, text: howOut(row?.out, state.people) },
    score: { ...b.score, teamId: inn?.batting, team: team?.name, short: team?.name },
    overComplete: Boolean(b.overDone), inningsComplete: Boolean(b.inningsDone), overRuns: b.overRuns ?? 0, overWickets: b.overWickets ?? 0,
    side: Math.min(11, fielding.length), keeper: fielding.find((p) => p.keeper)?.id ?? null, left: state.people[b.striker]?.hand === 'left', freeNext: match.rules.freeHit === true,
    commentary: ai ? { text: withNames(said.text, b, state.people), source: 'ai' } : { text: line(b, state.people, match.teams), source: 'auto' },
  };
}

const TOLD = ['ball', 'out', 'penalty'];
export const ballsOf = (state, match, lines) => state.feed.filter((b) => TOLD.includes(b.type)).map((b) => toBall(b, state, match, lines));

/** "38 needed from 21 balls", or what the other side has to do. */
export function chase(state, left) {
  const inn = state.innings.at(-1);
  if (!state.target || !inn || inn.n !== 2 || state.status === 'done') return null;
  const need = state.target - inn.runs;
  return { need, left, rate: left ? ((need * 6) / left).toFixed(2) : null };
}

export const clock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export function day(at) {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `Today, ${clock(at)}` : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
