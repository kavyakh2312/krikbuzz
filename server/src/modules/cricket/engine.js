/**
 * Scoring engine. Pure: (state, delivery) -> { state, ball }.
 * No clock, randomness or I/O, so every rule is unit-testable and a replayed
 * log always gives the same scorecard.
 *
 * Overs are never floats. `legalBalls` is authoritative; "5.3" is only formatting.
 */
export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;

const NO_BALL_DISMISSALS = new Set(['run out']);
const WIDE_DISMISSALS = new Set(['run out', 'stumped']);
const BOWLER_WICKETS = new Set(['bowled', 'caught', 'lbw', 'stumped', 'hit wicket']);
const DISMISSALS = new Set([...BOWLER_WICKETS, 'run out']);

export const formatOvers = (legalBalls) => `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
export const runRate = (runs, legalBalls) => (legalBalls ? Math.round((runs * 600) / legalBalls) / 100 : 0);

const newBatter = (p) => ({ id: p.id, name: p.name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null });
const newBowler = (p) => ({ id: p.id, name: p.name, balls: 0, runs: 0, wickets: 0, maidens: 0, dots: 0, wides: 0, noBalls: 0 });

function newInnings(number, batting, bowling, target = null) {
  const [a, b] = batting.players;
  return {
    number, teamId: batting.id, bowlingId: bowling.id, target,
    runs: 0, wickets: 0, legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: [newBatter(a), newBatter(b)],
    bowlers: [],
    strikerId: a.id, nonStrikerId: b.id, bowlerId: null, lastBowlerId: null,
    over: { runs: 0, wickets: 0, conceded: 0, legal: 0, started: false },
    overs: [],
    partnership: { runs: 0, balls: 0, batters: [a.name, b.name] },
    partnerships: [],
    fallOfWickets: [],
    freeHit: false,
    ended: false,
  };
}

export function createMatchState(teams, { oversPerInnings = 20, loop = 1 } = {}) {
  // Sides swap the first innings on alternate loops.
  const first = loop % 2 === 1 ? 0 : 1;
  return {
    loop, oversPerInnings, teams,
    current: 1,
    innings: [newInnings(1, teams[first], teams[1 - first])],
    complete: false,
    result: null,
  };
}

export const currentInnings = (state) => state.innings[state.current - 1];
export const teamOf = (state, id) => state.teams.find((t) => t.id === id);

/** The over that opens next for predictions, or null when none is left in this loop. */
export function nextOver(state) {
  if (state.complete) return null;
  const inn = currentInnings(state);
  const bowled = inn.overs.length;
  const upcoming = inn.over.started ? bowled + 2 : bowled + 1;
  if (upcoming <= state.oversPerInnings) return { innings: state.current, over: upcoming };
  return state.current === 1 ? { innings: 2, over: 1 } : null;
}

/** 'open' | 'locked' | 'invalid' for one over of the current loop. */
export function overStatus(state, innings, over) {
  if (innings > 2 || over > state.oversPerInnings) return 'invalid';
  if (state.complete || innings < state.current) return 'locked';
  if (innings > state.current) return 'open';
  const inn = currentInnings(state);
  const firstOpen = inn.overs.length + (inn.over.started ? 2 : 1);
  return over >= firstOpen ? 'open' : 'locked';
}

/** Bowlers allowed to start the next over: no one bowls two in a row or more than a fifth of the innings. */
export function eligibleBowlers(state) {
  const inn = currentInnings(state);
  const quota = Math.ceil(state.oversPerInnings / 5) * BALLS_PER_OVER;
  const pool = teamOf(state, inn.bowlingId).players.filter((p) => p.bowls);
  return pool.filter((p) => p.id !== inn.lastBowlerId && (inn.bowlers.find((b) => b.id === p.id)?.balls ?? 0) < quota);
}

function validate(state, d) {
  if (state.complete) throw new Error('match is complete');
  if (!['legal', 'wide', 'noball'].includes(d.kind)) throw new Error(`unknown delivery kind: ${d.kind}`);
  for (const k of ['batRuns', 'byes', 'legByes', 'wideRuns']) {
    const v = d[k] ?? 0;
    if (!Number.isInteger(v) || v < 0 || v > 6) throw new Error(`invalid ${k}`);
  }
  if (d.kind === 'wide' && (d.batRuns || d.byes || d.legByes)) throw new Error('a wide only scores wides');
  if (d.kind !== 'wide' && d.wideRuns) throw new Error('wideRuns needs a wide');
  if ([d.batRuns, d.byes, d.legByes].filter(Boolean).length > 1) throw new Error('runs come from one source');
  if (d.wicket) {
    if (!DISMISSALS.has(d.wicket.type)) throw new Error(`unknown dismissal: ${d.wicket.type}`);
    if (d.kind === 'wide' && !WIDE_DISMISSALS.has(d.wicket.type)) throw new Error(`cannot be ${d.wicket.type} off a wide`);
    if ((d.kind === 'noball' || currentInnings(state).freeHit) && !NO_BALL_DISMISSALS.has(d.wicket.type)) {
      throw new Error(`cannot be ${d.wicket.type} off a no-ball or free hit`);
    }
    if (d.wicket.type !== 'run out' && (d.batRuns || d.byes || d.legByes || d.wideRuns)) throw new Error('runs only count with a run out');
  }
}

function dismissalText(w, bowler) {
  switch (w.type) {
    case 'caught': return w.fielder === bowler ? `c & b ${bowler}` : `c ${w.fielder} b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'stumped': return `st ${w.fielder} b ${bowler}`;
    case 'run out': return `run out (${w.fielder})`;
    case 'hit wicket': return `hit wicket b ${bowler}`;
    default: return `b ${bowler}`;
  }
}

function finish(state) {
  const [one, two] = state.innings;
  const chasing = teamOf(state, two.teamId);
  const defending = teamOf(state, one.teamId);
  state.complete = true;
  if (two.runs > one.runs) {
    const n = MAX_WICKETS - two.wickets;
    state.result = { winnerId: chasing.id, text: `${chasing.name} won by ${n} wicket${n === 1 ? '' : 's'}` };
  } else if (two.runs < one.runs) {
    const n = one.runs - two.runs;
    state.result = { winnerId: defending.id, text: `${defending.name} won by ${n} run${n === 1 ? '' : 's'}` };
  } else {
    state.result = { winnerId: null, text: 'Match tied' };
  }
}

/**
 * Copy only what a ball can change: the current innings. Squads and a finished
 * innings are never written to, so the new state shares them. (Cloning all of
 * it took 94% of the engine's time.)
 */
function copyForUpdate(prev) {
  const old = currentInnings(prev);
  const row = (r) => ({ ...r });
  const inn = {
    ...old,
    extras: { ...old.extras },
    over: { ...old.over },
    partnership: { ...old.partnership },
    batters: old.batters.map(row),
    bowlers: old.bowlers.map(row),
    overs: [...old.overs],
    partnerships: [...old.partnerships],
    fallOfWickets: [...old.fallOfWickets],
  };
  return { inn, state: { ...prev, innings: prev.innings.map((i) => (i === old ? inn : i)) } };
}

export function applyDelivery(prev, d) {
  validate(prev, d);
  const { state, inn } = copyForUpdate(prev);
  const batting = teamOf(state, inn.teamId);
  const bowling = teamOf(state, inn.bowlingId);

  // The first ball of an over names its bowler.
  if (!inn.over.started) {
    const ok = eligibleBowlers(state);
    const pick = ok.find((p) => p.id === d.bowlerId);
    if (!pick) throw new Error(`bowler not allowed to start this over: ${d.bowlerId}`);
    if (!inn.bowlers.some((b) => b.id === pick.id)) inn.bowlers.push(newBowler(pick));
    inn.bowlerId = pick.id;
    inn.over = { runs: 0, wickets: 0, conceded: 0, legal: 0, started: true };
  }

  const striker = inn.batters.find((b) => b.id === inn.strikerId);
  const nonStriker = inn.batters.find((b) => b.id === inn.nonStrikerId);
  const bowler = inn.bowlers.find((b) => b.id === inn.bowlerId);
  const legal = d.kind === 'legal';
  const { batRuns = 0, byes = 0, legByes = 0, wideRuns = 0 } = d;
  const wides = d.kind === 'wide' ? 1 + wideRuns : 0;
  const noBalls = d.kind === 'noball' ? 1 : 0;
  const total = batRuns + byes + legByes + wides + noBalls;
  const conceded = batRuns + wides + noBalls; // byes and leg byes are not the bowler's

  inn.runs += total;
  inn.extras.wides += wides;
  inn.extras.noBalls += noBalls;
  inn.extras.byes += byes;
  inn.extras.legByes += legByes;
  inn.over.runs += total;
  inn.over.conceded += conceded;
  inn.partnership.runs += total;
  if (legal) {
    inn.legalBalls += 1;
    inn.over.legal += 1;
    bowler.balls += 1;
  }
  if (d.kind !== 'wide') { // a no-ball is still a ball faced
    striker.balls += 1;
    inn.partnership.balls += 1;
  }
  striker.runs += batRuns;
  if (batRuns === 4) striker.fours += 1;
  if (batRuns === 6) striker.sixes += 1;
  bowler.runs += conceded;
  bowler.wides += wides;
  bowler.noBalls += noBalls;
  if (legal && conceded === 0) bowler.dots += 1;

  const overNo = inn.overs.length + 1;
  const ballNo = legal ? inn.over.legal : inn.over.legal + 1;

  // Batters cross for each completed run; the penalty run itself is not run.
  const ran = batRuns + byes + legByes + wideRuns;
  if (ran % 2 === 1) [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];

  let wicket = null;
  if (d.wicket) {
    const out = d.wicket.type === 'run out' && d.wicket.out === 'nonStriker' ? nonStriker : striker;
    out.out = true;
    out.dismissal = dismissalText(d.wicket, bowler.name);
    inn.wickets += 1;
    inn.over.wickets += 1;
    if (BOWLER_WICKETS.has(d.wicket.type)) bowler.wickets += 1;
    inn.fallOfWickets.push({ wicket: inn.wickets, runs: inn.runs, overs: formatOvers(inn.legalBalls), player: out.name });
    inn.partnerships.push(inn.partnership);
    wicket = { type: d.wicket.type, playerId: out.id, player: out.name, text: out.dismissal, runs: out.runs, balls: out.balls };
    const next = batting.players[inn.batters.length];
    if (next && inn.wickets < MAX_WICKETS) {
      inn.batters.push(newBatter(next));
      if (inn.strikerId === out.id) inn.strikerId = next.id;
      else inn.nonStrikerId = next.id;
      const other = out === striker ? nonStriker : striker;
      inn.partnership = { runs: 0, balls: 0, batters: [other.name, next.name] };
    } else {
      inn.partnership = { runs: 0, balls: 0, batters: [] };
    }
  }

  const wasFreeHit = inn.freeHit;
  // A free hit carries over a wide or another no-ball until a legal ball is bowled.
  inn.freeHit = d.kind === 'noball' || (inn.freeHit && !legal);

  const overDone = inn.over.legal === BALLS_PER_OVER;
  const chased = inn.target !== null && inn.runs >= inn.target;
  const inningsDone = inn.wickets >= MAX_WICKETS || inn.legalBalls >= state.oversPerInnings * BALLS_PER_OVER || chased;
  const overRuns = inn.over.runs;
  const overWickets = inn.over.wickets;

  if (overDone || inningsDone) {
    if (overDone && inn.over.conceded === 0) bowler.maidens += 1;
    inn.overs.push({ over: overNo, runs: overRuns, wickets: overWickets, bowler: bowler.name, total: inn.runs });
    inn.lastBowlerId = inn.bowlerId;
    inn.bowlerId = null;
    inn.over = { runs: 0, wickets: 0, conceded: 0, legal: 0, started: false };
    if (overDone) [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
  }
  if (inningsDone) {
    inn.ended = true;
    if (inn.partnership.batters.length) inn.partnerships.push({ ...inn.partnership, unbroken: true });
  }

  const score = scoreOf(state, inn);
  const atCrease = [inn.strikerId, inn.nonStrikerId];
  const ball = {
    loop: state.loop,
    innings: inn.number,
    over: overNo,
    ball: ballNo,
    label: `${overNo - 1}.${ballNo}`,
    kind: d.kind,
    runs: total,
    batRuns,
    extras: { wides, noBalls, byes, legByes },
    boundary: batRuns === 4 || batRuns === 6 ? batRuns : null,
    wicket,
    ...(d.play && { play: d.play }), // how it was played; scoring never reads it
    ...(wasFreeHit && { freeHit: true }),
    batter: { id: striker.id, name: striker.name },
    bowler: { id: bowler.id, name: bowler.name },
    score,
    crease: { strikerId: inn.strikerId, nonStrikerId: inn.nonStrikerId },
    batters: inn.batters.filter((b) => atCrease.includes(b.id) || b === striker || b === nonStriker),
    bowling: bowler,
    overRuns,
    overWickets,
    overComplete: overDone,
    inningsComplete: inningsDone,
    matchComplete: false,
    result: null,
  };

  if (inningsDone) {
    if (state.current === 1) {
      state.innings.push(newInnings(2, bowling, batting, inn.runs + 1));
      state.current = 2;
    } else {
      finish(state);
      ball.matchComplete = true;
      ball.result = state.result;
    }
  }
  ball.nextPrediction = nextOver(state);
  return { state, ball };
}

export function scoreOf(state, inn = currentInnings(state)) {
  const team = teamOf(state, inn.teamId);
  const left = state.oversPerInnings * BALLS_PER_OVER - inn.legalBalls;
  const need = inn.target === null ? null : Math.max(0, inn.target - inn.runs);
  return {
    teamId: team.id, team: team.name, short: team.short,
    runs: inn.runs, wickets: inn.wickets,
    legalBalls: inn.legalBalls, overs: formatOvers(inn.legalBalls),
    runRate: runRate(inn.runs, inn.legalBalls),
    target: inn.target, required: need, ballsLeft: left,
    requiredRate: need === null || left === 0 ? null : Math.round((need * 600) / left) / 100,
  };
}
