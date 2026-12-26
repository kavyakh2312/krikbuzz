import { SECTORS } from './wheel.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const nameIn = (people) => (id) => (id === 'sub' ? 'a substitute' : people[id]?.name ?? 'someone');

/** How the toss went, or null while nothing has happened. */
export function tossText(toss, teams) {
  if (!toss) return null;
  if (toss.status === 'skipped') return 'No toss';
  if (!toss.winner) return `The coin landed on ${toss.side}`;
  return `${teams.find((t) => t.id === toss.winner).name} won the toss and chose to ${toss.chose}`;
}

/** Who stands behind each stand-in of an AI line. */
export const ROLES = {
  '[batter]': (b) => b.striker,
  '[bowler]': (b) => b.bowler,
  '[out]': (b) => b.wicket?.player,
  '[fielder]': (b) => (b.wicket?.by?.length === 1 && b.wicket.by[0] !== b.bowler ? b.wicket.by[0] : null),
};

/** An AI line with today's names in it. */
export function withNames(text, b, people) {
  const name = nameIn(people);
  return cap(text.replace(/\[[a-z]+\]/g, (r) => name(ROLES[r]?.(b))));
}

/** "c Dev b Kabir", as it goes on a scorecard. */
export function howOut(out, people) {
  if (!out) return 'not out';
  const name = nameIn(people);
  const by = out.by?.length ? out.by.map((id) => (id === 'sub' ? 'sub' : name(id))).join('/') : null;
  const b = out.bowler ? `b ${name(out.bowler)}` : '';
  switch (out.type) {
    case 'bowled': return b;
    case 'caught': return out.by?.[0] === out.bowler ? `c & ${b}` : `c ${by ?? '(not recorded)'} ${b}`;
    case 'lbw': return `lbw ${b}`;
    case 'stumped': return `st ${by ?? '(not recorded)'} ${b}`;
    case 'hit wicket': return `hit wicket ${b}`;
    case 'run out': return by ? `run out (${by})` : 'run out';
    case 'obstructing': return 'obstructing the field';
    case 'hit twice': return 'hit the ball twice';
    default: return out.type;
  }
}

/** What a ball was, in a few words. */
export function outcome(b, people) {
  if (b.type === 'out') return `${nameIn(people)(b.player)} ${b.how === 'run out' ? 'run out backing up' : b.how}`;
  if (b.kind === 'dead') return 'dead ball';
  const parts = [];
  if (b.kind === 'wide') parts.push(b.extras.wides > 1 ? `${b.extras.wides} wides` : 'wide');
  if (b.kind === 'noball') parts.push('no-ball');
  if (b.batRuns) parts.push(b.boundary === 6 ? 'six' : b.boundary === 4 && b.batRuns === 4 ? 'four' : `${plural(b.batRuns, 'run')}${b.overthrow ? ' with overthrows' : ''}`);
  if (b.extras.byes) parts.push(plural(b.extras.byes, 'bye'));
  if (b.extras.legByes) parts.push(plural(b.extras.legByes, 'leg bye'));
  if (b.wicket) parts.push('wicket');
  if (b.deliberate) parts.push('deliberate short run, five penalty runs');
  return parts.join(', ') || 'no run';
}

const toWhere = (b) => (b.shot?.touch === 'hit' && b.shot.sector != null ? ` towards ${SECTORS[b.shot.sector].toLowerCase()}` : '');

/** One line for a ball, written only from what was recorded. The number picks the wording, so it never changes. */
export function line(b, people, teams = []) {
  const name = nameIn(people);
  const team = (id) => teams.find((t) => t.id === id)?.name ?? 'The side';
  const v = (...options) => options[b.seq % options.length];
  if (b.type === 'penalty') return `${plural(b.runs, 'penalty run')} to ${team(b.to)}${b.reason ? `: ${b.reason}` : ''}.`;
  if (b.type === 'out') {
    const who = name(b.player);
    if (b.how === 'run out') return `${who} is run out at the bowler’s end, out of the crease before the ball was bowled.`;
    if (b.how === 'timed out') return `${who} is timed out.`;
    return b.how === 'retired hurt' ? `${who} retires hurt.` : `${who} retires out.`;
  }
  if (b.type !== 'ball') return '';
  const [bat, bowl] = [name(b.striker), name(b.bowler)];
  const where = toWhere(b);
  if (b.kind === 'dead') return 'Dead ball. It doesn’t count.';
  let text;
  if (b.wicket) {
    const { type, player, by } = b.wicket;
    const who = name(player);
    const catcher = by?.[0];
    text = {
      bowled: `Bowled! ${bowl} gets ${who}.`,
      caught: catcher === b.bowler ? `Caught and bowled! ${bowl} gets ${who}.` : `Caught! ${who} is out${catcher ? `, taken by ${name(catcher)}` : ''}${where}.`,
      lbw: `LBW! ${bowl} gets ${who}.`,
      stumped: `Stumped! ${catcher ? `${name(catcher)} beats ${who}` : `${who} is out`} off ${bowl}.`,
      'hit wicket': `Hit wicket! ${who} is out to ${bowl}.`,
      'run out': `Run out! ${who} is short${catcher ? `, thanks to ${name(catcher)}` : ''}.`,
      obstructing: `${who} is out for obstructing the field.`,
      'hit twice': `${who} is out for hitting the ball twice.`,
    }[type];
    text += ` Gone for ${b.wicket.runs} from ${plural(b.wicket.balls, 'ball')}.`;
    if (b.runs) text += ` ${cap(plural(b.runs, 'run'))} on the ball.`;
  } else if (b.kind === 'wide') text = b.extras.wides > 1 ? `Wide from ${bowl}, and ${plural(b.extras.wides, 'run')} come from it.` : v(`Wide from ${bowl}.`, `${bowl} strays: a wide.`);
  else if (b.batRuns) {
    const nb = b.kind === 'noball' ? 'No-ball, and ' : '';
    if (b.boundary === 6) text = nb ? `${nb}${bat} hits it for six${where}!` : v(`Six! ${bat} clears the rope${where}.`, `${bat} hits ${bowl} for six${where}.`);
    else if (b.boundary === 4) text = nb ? `${nb}${bat} hits it for four${where}.` : v(`Four! ${bat} finds the rope${where}.`, `${bat} hits ${bowl} for four${where}.`);
    else if (b.overthrow) text = `${nb || ''}${bat} gets ${plural(b.batRuns, 'run')}, with overthrows.`;
    else text = nb ? `${nb}${bat} takes ${plural(b.batRuns, 'run')}${where}.` : v(`${bat} takes ${plural(b.batRuns, 'run')}${where}.`, `${cap(plural(b.batRuns, 'run'))} to ${bat}${where}.`);
  } else if (b.extras.byes || b.extras.legByes) {
    const what = b.extras.byes ? plural(b.extras.byes, 'bye') : plural(b.extras.legByes, 'leg bye');
    text = `${b.kind === 'noball' ? 'No-ball, and ' : ''}${b.kind === 'noball' ? what : cap(what)} to the total.`;
  } else if (b.kind === 'noball') text = `No-ball from ${bowl}.`;
  else if (b.shot?.touch === 'missed') text = `${bat} plays and misses.`;
  else if (b.shot?.touch === 'left') text = `${bat} leaves it alone.`;
  else text = v(`No run. ${bowl} to ${bat}.`, `${bat} can’t score off ${bowl}${where && `, hit${where}`}.`, `Dot ball from ${bowl}.`);
  if (b.short && !b.deliberate && !b.wicket) text += ` ${cap(plural(b.short, 'short run'))}, not counted.`;
  if (b.deliberate) text += ' A deliberate short run: no runs, and five to the fielding side.';
  if (b.overDone) text += ` ${plural(b.overRuns, 'run')} from the over.`;
  return text;
}

/** "Street Kings won by 3 wickets" */
export function resultText(result, teams) {
  if (!result) return '';
  const name = (id) => teams.find((t) => t.id === id)?.name ?? 'The side';
  if (result.kind === 'runs' || result.kind === 'wickets') return `${name(result.winner)} won by ${plural(result.margin, result.kind.slice(0, -1))}`;
  return { tie: 'Match tied', 'no result': 'No result', abandoned: 'Match abandoned, no result', incomplete: 'Not finished, no result' }[result.kind] ?? '';
}
