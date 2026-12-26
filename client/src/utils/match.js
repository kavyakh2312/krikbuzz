const upsert = (rows, row) => (rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? { ...r, ...row } : r)) : [...rows, row]);

/** Advance a match snapshot by one ball, using only values the server sent. */
export function applyBall(match, b) {
  if (b.seq <= match.seq) return match;
  const fresh = b.loop !== match.loop;
  let cards = fresh ? [] : match.scorecard;
  const card = cards.find((c) => c.number === b.innings) ?? {
    number: b.innings, batters: [], bowlers: [], overs: [], yetToBat: [], fallOfWickets: [], partnerships: [], partnership: { runs: 0, balls: 0, batters: [] }, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
  };
  const extras = Object.fromEntries(Object.entries(card.extras).map(([k, v]) => [k, v + b.extras[k]]));
  const next = {
    ...card, ...b.score, extras,
    ended: b.inningsComplete,
    batters: b.batters.reduce(upsert, card.batters),
    yetToBat: card.yetToBat.filter((n) => !b.batters.some((x) => x.name === n)),
    bowlers: upsert(card.bowlers, { ...b.bowling, economy: b.bowling.balls ? Math.round((b.bowling.runs * 600) / b.bowling.balls) / 100 : 0 }),
    overs: b.overComplete || b.inningsComplete ? [...card.overs, { over: b.over, runs: b.overRuns, wickets: b.overWickets, bowler: b.bowler.name }] : card.overs,
    fallOfWickets: b.wicket ? [...card.fallOfWickets, { wicket: b.score.wickets, runs: b.score.runs, overs: b.score.overs, player: b.wicket.player }] : card.fallOfWickets,
  };
  cards = [...cards.filter((c) => c.number !== b.innings), next].sort((x, y) => x.number - y.number);
  return {
    ...match, seq: b.seq, loop: b.loop, innings: b.innings, score: b.score, crease: b.crease, nextPrediction: b.nextPrediction, result: b.result, scorecard: cards,
    firstInnings: b.innings === 2 ? cards.find((c) => c.number === 1) ?? match.firstInnings : null,
  };
}

/**
 * When the first innings ends, the API is already at the chase, on 0/0. Fans want the
 * total that was just made, so it stays up until the first ball of the chase.
 */
export function atBreak(match, last) {
  if (!last?.inningsComplete || last.seq !== match.seq || last.innings >= match.innings) return match;
  return { ...match, innings: last.innings, score: last.score, crease: last.crease, firstInnings: null };
}

/**
 * After a reconnect: true when the server can't carry on from our last ball. Its history
 * was reset, or the balls we missed are older than it keeps.
 */
export const startOver = (welcome, last) => welcome.lastSeq < last || welcome.replayFrom > last;

/** What goes inside a ball marker, and the words a screen reader hears. */
export function mark(b) {
  if (b.wicket) return { text: 'W', kind: 'wicket', label: `Wicket, ${b.wicket.player}` };
  if (b.kind === 'wide') return { text: b.runs > 1 ? `${b.runs}wd` : 'wd', kind: 'extra', label: plural(b.runs, 'wide') };
  if (b.kind === 'noball') return { text: b.batRuns ? `${b.batRuns}nb` : 'nb', kind: b.boundary ? 'boundary' : 'extra', label: `No-ball, ${plural(b.runs, 'run')}` };
  if (b.extras.byes) return { text: `${b.extras.byes}b`, kind: 'extra', label: plural(b.extras.byes, 'bye') };
  if (b.extras.legByes) return { text: `${b.extras.legByes}lb`, kind: 'extra', label: plural(b.extras.legByes, 'leg bye') };
  if (b.boundary === 6) return { text: '6', kind: 'six', label: 'Six' };
  if (b.boundary === 4) return { text: '4', kind: 'boundary', label: 'Four' };
  return { text: b.batRuns ? String(b.batRuns) : '•', kind: b.batRuns ? 'run' : 'dot', label: b.batRuns ? plural(b.batRuns, 'run') : 'Dot ball' };
}

/** The result of a ball in a word or two, for places that already name the players. */
export function result(b) {
  const m = mark(b);
  return { kind: m.kind, text: b.wicket ? 'Wicket' : m.label };
}

/** Legal balls before the next over to predict begins: 0 means the next ball starts it. Null when it opens the next innings. */
export function ballsUntil({ nextPrediction: next, innings, score }) {
  return next && next.innings === innings ? (next.over - 1) * 6 - score.legalBalls : null;
}

/** The stand still going on, worked out from the totals, so it is right after every ball and not only after a refresh. */
export function currentStand(card) {
  const done = card.partnerships;
  if (card.ended || done.length !== card.fallOfWickets.length) return null;
  const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
  return { runs: card.runs - sum(done, 'runs'), balls: sum(card.batters, 'balls') - sum(done, 'balls'), batters: card.batters.filter((b) => !b.out).map((b) => b.name) };
}

export const overs = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const surname = (name) => name.split(' ').at(-1);
