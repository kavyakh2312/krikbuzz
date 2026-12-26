import { RULES } from './settings.js';

/*
 * Scores a friendly match from what happened. The same set-up and the same events
 * always give the same match: no clock, no chance, no storage. The server's run of
 * this file is official; the browser runs it too, to preview a ball or work offline.
 *
 * Law numbers are MCC's (2017 Code, 4th edition 2026). See docs/community-scoring.md.
 */

/** This can't happen in cricket, or not at this point. `seq` is the event that is impossible. */
export class RuleError extends Error {
  constructor(code, message, seq) {
    super(message);
    Object.assign(this, { code, seq });
  }
}
const fail = (code, message) => { throw new RuleError(code, message); };

const NO_RUNS = ['bowled', 'caught', 'lbw', 'stumped', 'hit wicket', 'hit twice']; // 18.8, 34.4
const BOWLERS = ['bowled', 'caught', 'lbw', 'stumped', 'hit wicket'];
const ALLOWED = {
  valid: [...NO_RUNS, 'run out', 'obstructing'],
  wide: ['stumped', 'run out', 'hit wicket', 'obstructing'], // 22.9
  noball: ['run out', 'obstructing', 'hit twice'], // 21.15
};
/** The ways to be out on this ball. A free hit is a local rule: only what a no-ball allows. */
export const waysOut = (kind, freeHit = false) => ALLOWED[kind].filter((w) => !freeHit || ALLOWED.noball.includes(w));

/**
 * The events that count, after every correction. A `revise` names an event and what
 * replaces it, or null to take it away. `swap` exchanges two batters from one point on.
 */
export function effective(events) {
  const first = new Map();
  let now = new Map();
  for (const e of events) {
    if (e.type !== 'revise') { first.set(e.seq, e); now.set(e.seq, e); continue; }
    for (const { target, event } of e.changes ?? []) {
      const was = first.get(target);
      if (!was) throw new RuleError('no_such_event', 'That ball isn’t in this match.', target);
      // Taken back and then put back as it was: nothing has been corrected.
      if (event) now.set(target, alike(event, was) ? was : { ...event, seq: target, at: was.at, revised: e.seq });
      else now.delete(target);
    }
    if (e.swap) {
      const { from, a, b } = e.swap;
      const other = (id) => (id === a ? b : id === b ? a : id);
      now = new Map([...now].map(([seq, x]) => [seq, seq < from ? x : exchange(x, other)]));
    }
  }
  return [...now.values()].sort((x, y) => x.seq - y.seq);
}

const plain = ({ seq, at, ...e }) => JSON.stringify(e, Object.keys(e).concat(Object.keys(e.wicket ?? {})).sort());
const alike = (a, b) => plain(a) === plain(b);

function exchange(e, other) {
  const out = { ...e };
  for (const key of ['striker', 'other', 'next', 'faces']) if (out[key]) out[key] = other(out[key]);
  if (['out', 'batter'].includes(out.type)) out.player = other(out.player);
  if (out.wicket) out.wicket = { ...out.wicket, out: other(out.wicket.out) };
  return out;
}

export const overs = (inn) => `${done(inn)}.${inn.current?.valid ?? 0}`;
const done = (inn) => inn.overs.filter((o) => o.done).length;

/** Valid balls still to come: the overs left, plus what remains of this one. */
export function ballsLeft(state, inn = state.innings.at(-1)) {
  if (!inn) return state.overs * 6;
  const now = inn.current?.valid ?? 0;
  const whole = (state.overs - done(inn)) * 6;
  return Math.max(0, now >= 6 ? whole - 5 : whole - now); // the umpire carried the over on: one more ball
}

/** Overs as a number, for rates only. Never for showing. */
export const oversBowled = (inn) => done(inn) + Math.min(5, inn.current?.valid ?? 0) / 6;

export function build(setup, events) {
  const m = new Game(setup);
  for (const e of effective(events)) {
    try { m.apply(e); } catch (err) {
      if (err instanceof RuleError) err.seq ??= e.seq;
      throw err;
    }
  }
  return m.finish();
}

class Game {
  constructor(setup) {
    this.setup = setup;
    this.rules = { ...RULES, ...setup.rules };
    this.people = new Map(setup.teams.flatMap((t) => t.players.map((p) => [p.id, { ...p, team: t.id }])));
    this.shots = new Map();
    this.pending = {}; // penalty runs waiting for a side's next innings
    this.s = { status: 'ready', overs: setup.overs, size: setup.teams[0].players.length, innings: [], target: null, result: null, paused: false, feed: [], closed: false };
  }

  get inn() { return this.s.innings.at(-1); }

  get limit() { return Math.min(this.rules.wickets ?? Infinity, this.rules.lastAlone ? this.s.size : this.s.size - 1); }

  name(id) { return this.people.get(id)?.name ?? 'This player'; }

  apply(e) {
    const act = this[`on_${e.type}`];
    if (!act) fail('unknown_event', 'This isn’t something that can be scored.');
    if (this.s.closed && e.type !== 'shot') fail('match_over', 'The match is closed.');
    if (this.s.status === 'done' && !['penalty', 'shot', 'over', 'finish'].includes(e.type)) fail('match_over', 'The match is over.');
    act.call(this, e);
  }

  live() {
    if (this.s.status !== 'live') fail('no_innings', this.s.status === 'ready' ? 'Start the match first.' : 'Start the next innings first.');
    return this.inn;
  }

  // Innings

  on_start(e) {
    const { s, setup } = this;
    if (!['ready', 'break'].includes(s.status)) fail('already_started', 'This innings has started.');
    if (setup.teams.some((t) => t.players.length !== s.size) || s.size < 2) fail('unequal_teams', 'Both teams need the same number of players, two or more.');
    const [x, y] = setup.teams.map((t) => t.id);
    const won = setup.toss?.winner;
    const skipped = setup.toss?.status === 'skipped';
    if (!won && !skipped) fail('no_toss', 'Record the toss first.');
    if (skipped && !s.innings.length && ![x, y].includes(e.bats)) fail('need_side', 'Choose who bats first.');
    const firstUp = skipped ? e.bats : setup.toss.chose === 'bat' ? won : won === x ? y : x;
    const batting = s.innings.length ? this.inn.bowling : firstUp;
    const bowling = batting === x ? y : x;
    const penalties = this.pending[batting] ?? 0;
    this.pending[batting] = 0;
    s.innings.push({
      n: s.innings.length + 1, batting, bowling, runs: penalties, wickets: 0, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalties },
      batters: [], bowlers: [], facing: null, other: null, bowler: null, before: [], overs: [], current: null, fow: [], stands: [], stand: null, freeHit: false, alone: false, ended: null,
    });
    s.status = 'live';
    const [facing, other] = e.openers ?? [];
    if (!facing || !other || facing === other) fail('need_openers', 'Choose two different openers.');
    this.bring(facing, 'facing');
    this.bring(other, 'other');
    this.useBowler(e.bowler);
    s.feed.push({ type: 'start', seq: e.seq, at: e.at, innings: this.inn.n });
    this.review();
  }

  on_endInnings(e) {
    this.end(this.live(), e.reason === 'declared' ? 'declared' : 'all out');
    this.s.feed.push({ type: 'endInnings', seq: e.seq, at: e.at, innings: this.inn.n, reason: this.inn.ended });
  }

  end(inn, why) {
    inn.ended = why;
    this.closeStand(inn, false);
    inn.stand = null;
    this.review();
  }

  /** Works out the target, whether the chase is over, and the result. Penalty runs can reopen a finished chase (41.17). */
  review() {
    const { s } = this;
    const [one, two] = s.innings;
    s.target = one?.ended ? one.runs + 1 : null;
    if (two) {
      if (two.runs >= s.target) { if (!two.ended) { this.closeStand(two, false); two.stand = null; } two.ended = 'target'; }
      else if (two.ended === 'target') {
        two.ended = two.wickets >= this.limit ? 'all out' : done(two) >= s.overs ? 'overs' : null;
        if (!two.ended && two.facing && two.other) this.openStand(two);
      }
    }
    if (s.closed) return;
    s.status = !one ? 'ready' : !one.ended ? 'live' : !two ? 'break' : two.ended ? 'done' : 'live';
    s.result = null;
    if (s.status !== 'done') return;
    if (two.runs >= s.target) s.result = { kind: 'wickets', winner: two.batting, margin: Math.max(1, this.limit - two.wickets) }; // 16.7
    else if (two.runs === one.runs) s.result = { kind: 'tie' };
    else s.result = { kind: 'runs', winner: one.batting, margin: one.runs - two.runs };
  }

  on_finish(e) {
    this.s.status = 'done';
    this.s.closed = true;
    this.s.paused = false;
    this.s.result = { kind: e.how };
    this.s.feed.push({ type: 'finish', seq: e.seq, at: e.at, how: e.how, innings: this.inn?.n ?? 0 });
  }

  on_pause(e) { this.live(); this.s.paused = Boolean(e.on); }

  // Batters

  row(inn, id) {
    let r = inn.batters.find((b) => b.id === id);
    if (!r) inn.batters.push(r = { id, runs: 0, balls: 0, fours: 0, sixes: 0, status: 'batting', out: null });
    return r;
  }

  /** Who may come in now. `ask` marks a batter who retired out: the other captain must agree (25.4). */
  waiting(inn = this.inn) {
    const list = [];
    for (const p of this.people.values()) {
      if (p.team !== inn.batting || p.gone || p.cannotBat) continue;
      const r = inn.batters.find((b) => b.id === p.id);
      if (!r) list.push({ id: p.id });
      else if (r.status === 'hurt') list.push({ id: p.id, hurt: true });
      else if (r.status === 'retired') list.push({ id: p.id, ask: !this.rules.retiredReturn });
    }
    return list;
  }

  bring(id, seat, agreed = false) {
    const { inn } = this;
    const who = this.people.get(id);
    if (!who || who.team !== inn.batting) fail('not_in_team', `${this.name(id)} isn’t in the batting team.`);
    const r = inn.batters.find((b) => b.id === id);
    if (r?.status === 'batting') fail('already_batting', `${who.name} is already batting.`);
    if (r?.status === 'out') fail('already_out', `${who.name} is already out.`);
    if (who.gone || who.cannotBat) fail('cannot_bat', `${who.name} can’t bat in this innings.`);
    if (r?.status === 'retired' && !this.rules.retiredReturn && !agreed) fail('needs_consent', `${who.name} retired out. The other captain must agree before they bat again.`);
    Object.assign(this.row(inn, id), { status: 'batting', out: null });
    inn[seat] = id;
    if (inn.facing && inn.other) this.openStand(inn);
  }

  openStand(inn) {
    inn.stand = { wicket: inn.wickets + 1, runs: 0, balls: 0, batters: [inn.facing, inn.other].filter(Boolean), of: { [inn.facing]: 0, [inn.other]: 0 } };
  }

  closeStand(inn, broken = true) {
    if (inn.stand && (inn.stand.balls || inn.stand.runs || broken)) inn.stands.push({ ...inn.stand, broken });
    inn.stand = null;
  }

  dismiss(inn, id, out) {
    const r = this.row(inn, id);
    const hurt = out.type === 'retired hurt';
    r.status = hurt ? 'hurt' : out.type === 'retired out' ? 'retired' : 'out';
    r.out = out;
    this.closeStand(inn);
    if (hurt) return;
    inn.wickets += 1;
    if (inn.current) inn.current.wickets += 1;
    inn.fow.push({ wicket: inn.wickets, runs: inn.runs, overs: overs(inn), player: id });
  }

  /** Fills the empty end, or ends the innings when it can't be filled (13.3). */
  replaceOut(inn, next, agreed) {
    const seat = inn.facing ? 'other' : 'facing';
    if (inn.wickets >= this.limit) return this.end(inn, 'all out');
    const nobody = next === 'none' || !this.waiting(inn).length;
    if (nobody && this.rules.lastAlone && (inn.facing || inn.other)) {
      inn.facing ??= inn.other;
      inn.other = null;
      inn.alone = true;
      return this.openStand(inn);
    }
    if (nobody) return this.end(inn, 'all out');
    if (next) this.bring(next, seat, agreed);
    return undefined;
  }

  on_batter(e) {
    const inn = this.live();
    if (inn.alone || (inn.facing && inn.other)) fail('nobody_needed', 'Both batters are in.');
    this.replaceOut(inn, e.player, e.agreed);
  }

  on_swap() {
    const inn = this.live();
    this.turn(inn);
  }

  turn(inn) { if (!inn.alone) [inn.facing, inn.other] = [inn.other, inn.facing]; }

  /** A wicket that isn't part of a ball. */
  on_out(e) {
    const inn = this.live();
    const { how, player } = e;
    if (how === 'timed out') { // 40: no ball is recorded
      if (inn.alone || (inn.facing && inn.other)) fail('nobody_needed', 'Nobody is due in.');
      if (!this.waiting(inn).some((w) => w.id === player)) fail('already_out', `${this.name(player)} isn’t due in.`);
    } else {
      if (![inn.facing, inn.other].includes(player)) fail('not_batting', `${this.name(player)} isn’t batting at this point.`);
      if (how === 'run out' && player !== inn.other) fail('not_backing_up', 'Only the batter at the bowler’s end can be run out before the ball.');
      if (!['run out', 'retired hurt', 'retired out'].includes(how)) fail('unknown_wicket', 'Choose how the batter left.');
      inn[inn.facing === player ? 'facing' : 'other'] = null;
    }
    const label = overs(inn);
    const over = Math.max(1, inn.overs.length);
    this.dismiss(inn, player, { type: how, by: e.by ?? [], bowler: null });
    this.replaceOut(inn, e.next, e.agreed);
    this.s.feed.push({ type: 'out', seq: e.seq, at: e.at, innings: inn.n, how, player, by: e.by ?? [], label, over, score: this.score(inn), inningsDone: Boolean(inn.ended) });
  }

  on_replace(e) {
    if (!this.rules.replacements) fail('rule_off', 'This match doesn’t allow players to be replaced.');
    const old = this.people.get(e.out);
    if (!old || old.gone) fail('not_in_team', 'Choose who is leaving.');
    if (this.people.has(e.in.id)) fail('duplicate_player', 'That player is already in the match.');
    const { inn } = this;
    if (inn && !inn.ended && [inn.facing, inn.other, inn.bowler].includes(e.out)) fail('in_play', `${old.name} is batting or bowling. Retire them or change the bowler first.`);
    old.gone = true;
    const batted = this.s.innings.some((i) => i.batters.some((b) => b.id === e.out));
    this.people.set(e.in.id, { hand: 'right', ...e.in, team: old.team, cannotBat: batted || old.cannotBat }); // 1.2, 24
  }

  // Bowlers

  figures(inn, id) {
    let r = inn.bowlers.find((b) => b.id === id);
    if (!r) inn.bowlers.push(r = { id, runs: 0, wickets: 0, wides: 0, noBalls: 0 });
    return r;
  }

  /** Why this player may not bowl now, or null. */
  barred(id, inn = this.inn) {
    const p = this.people.get(id);
    if (!p || p.team !== inn.bowling || p.gone) return ['not_in_team', `${this.name(id)} isn’t in the bowling team.`];
    if (!this.rules.consecutive && inn.before.includes(id)) return ['bowler_twice', `${p.name} bowled in the last over.`]; // 17.6 to 17.8
    const max = this.rules.maxOvers;
    if (max && !inn.current?.bowlers.includes(id) && inn.overs.filter((o) => o.bowlers.includes(id)).length >= max) return ['bowler_limit', `${p.name} has bowled ${max} already.`];
    return null;
  }

  useBowler(id) {
    const { inn } = this;
    if (!id) fail('need_bowler', 'Choose the bowler.');
    if (id === inn.bowler) return;
    const no = this.barred(id);
    if (no) fail(...no);
    this.figures(inn, id);
    inn.bowler = id;
    if (!inn.current) inn.overs.push(inn.current = { n: inn.overs.length + 1, runs: 0, charged: 0, wickets: 0, valid: 0, by: {}, bowlers: [], done: false });
    if (!inn.current.balls) inn.current.bowlers = [id]; // chosen, then changed before a ball was bowled
    else if (!inn.current.bowlers.includes(id)) inn.current.bowlers.push(id);
  }

  on_bowler(e) { this.live(); this.useBowler(e.player); }

  on_over(e) {
    if (e.how === 'end') { // the umpire's count stands (17.5)
      const inn = this.live();
      if (!inn.current?.valid) fail('no_balls_yet', 'No ball of this over has counted yet.');
      this.endOver(inn);
      if (done(inn) >= this.s.overs) this.end(inn, 'overs');
      return;
    }
    const { inn } = this;
    const last = inn?.overs.at(-1);
    if (!last?.done || inn.current || (inn.ended && inn.ended !== 'overs')) fail('over_not_ended', 'Only an over that has just ended can go on.');
    last.done = false;
    inn.current = last;
    inn.bowler = last.bowlers.at(-1);
    inn.before = inn.overs.at(-2)?.bowlers ?? [];
    this.turn(inn);
    if (inn.ended) {
      inn.ended = null;
      const stand = inn.stands.at(-1);
      if (stand && !stand.broken) { inn.stands.pop(); inn.stand = stand; } else if (inn.facing && inn.other) this.openStand(inn);
      this.review();
    }
  }

  endOver(inn) {
    inn.current.done = true;
    inn.before = inn.current.bowlers;
    inn.current = null;
    inn.bowler = null;
    this.turn(inn);
  }

  // Runs that belong to no ball

  on_penalty(e) {
    if (!this.s.innings.length) fail('no_innings', 'Start the match first.');
    this.penalty(e.to, e.runs ?? 5);
    this.s.feed.push({ type: 'penalty', seq: e.seq, at: e.at, innings: this.inn.n, label: overs(this.inn), over: Math.max(1, this.inn.overs.length), to: e.to, runs: e.runs ?? 5, reason: e.reason ?? '', score: this.score(this.inn) });
    this.review();
  }

  penalty(team, runs) { // 41.17, 18.6
    const inn = this.s.innings.findLast((i) => i.batting === team);
    if (!inn) { this.pending[team] = (this.pending[team] ?? 0) + runs; return; }
    inn.runs += runs;
    inn.extras.penalties += runs;
  }

  // A ball

  on_ball(e) {
    const inn = this.live();
    const { s } = this;
    if (!inn.facing || (!inn.other && !inn.alone)) fail('need_batter', 'Choose the next batter first.');
    if (e.striker && e.striker !== inn.facing) {
      if (e.striker === inn.other) this.turn(inn); // the record of who faced stands
      else fail('not_batting', `${this.name(e.striker)} isn’t batting at this point.`);
    }
    if (e.other && !inn.alone && e.other !== inn.other) fail('not_batting', `${this.name(e.other)} isn’t batting at this point.`);
    if (e.bowler || !inn.bowler) this.useBowler(e.bowler);
    s.paused = false;

    const { facing: striker, other: partner, bowler, current: over } = inn;
    const wasFree = inn.freeHit;
    const { kind } = e;
    const label = `${done(inn)}.${over.valid + 1}`;
    const entry = { type: 'ball', seq: e.seq, at: e.at, revised: e.revised, innings: inn.n, over: over.n, label, kind, striker, other: partner, bowler, freeHit: wasFree, wicket: null };
    over.balls = (over.balls ?? 0) + 1;
    if (kind === 'dead') { // 20.7
      s.feed.push({ ...entry, runs: 0, batRuns: 0, boundary: 0, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }, score: this.score(inn) });
      return;
    }

    const play = this.readBall(e, inn, wasFree);
    let { wicket } = play;
    const extra = kind === 'valid' ? 0 : 1;
    let { runs } = play;
    // The match ends with the winning run. A boundary counts in full if they hadn't already run enough (16.6).
    const need = inn.n === 2 ? s.target - inn.runs - extra : Infinity;
    if (need <= 0) { runs = 0; wicket = null; } else if (play.completed >= need) { runs = need; wicket = null; }

    const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
    let batRuns = 0;
    if (kind === 'wide') extras.wides = 1 + runs; // 22.7
    else {
      extras.noBalls = extra;
      if (e.off === 'bat') batRuns = runs;
      else extras[e.off === 'body' ? 'legByes' : 'byes'] = runs;
    }
    const total = extra + runs;
    const charged = batRuns + extras.wides + extras.noBalls;
    const boundary = play.boundary && need > 0 && play.completed < need ? play.boundary : 0;

    inn.runs += total;
    for (const k of Object.keys(extras)) inn.extras[k] += extras[k];
    const bat = this.row(inn, striker);
    const faced = kind === 'wide' ? 0 : 1;
    bat.runs += batRuns;
    bat.balls += faced;
    if (boundary && e.off === 'bat') bat[boundary === 6 ? 'sixes' : 'fours'] += 1;
    const bowl = this.figures(inn, bowler);
    bowl.runs += charged;
    if (kind === 'wide') bowl.wides += extras.wides;
    if (kind === 'noball') bowl.noBalls += 1;
    over.runs += total;
    over.charged += charged;
    if (kind === 'valid') { over.valid += 1; over.by[bowler] = (over.by[bowler] ?? 0) + 1; }
    if (inn.stand) { inn.stand.runs += total; inn.stand.balls += faced; inn.stand.of[striker] += batRuns; }
    if (this.rules.freeHit) inn.freeHit = kind === 'noball' || (wasFree && kind === 'wide');
    if (e.deliberate) this.penalty(inn.bowling, 5); // 18.5

    if (wicket) this.fall(e, inn, wicket, play, { striker, partner, bowler });
    else if (e.deliberate) { if (e.faces === inn.other) this.turn(inn); } else if (play.turned) this.turn(inn);

    const over6 = over.valid >= 6 && kind === 'valid';
    if (over6) this.endOver(inn);
    if (!inn.ended && over6 && done(inn) >= s.overs) this.end(inn, 'overs');
    this.review();
    const w = wicket && { type: wicket.type, player: wicket.out, by: wicket.by ?? [], end: wicket.end ?? 'striker', credited: BOWLERS.includes(wicket.type) };
    if (w) { const r = this.row(inn, w.player); w.runs = r.runs; w.balls = r.balls; }
    s.feed.push({
      ...entry, runs: total, batRuns, extras, boundary, off: e.off ?? null, ran: e.ran ?? 0, overthrow: Boolean(e.overthrow), short: e.short ?? 0, crossed: Boolean(e.crossed), deliberate: Boolean(e.deliberate),
      wicket: w, score: this.score(inn), overDone: over6, overRuns: over.runs, overWickets: over.wickets, inningsDone: Boolean(inn.ended),
    });
  }

  /** Checks one ball against the Laws, and works out its runs before any question of winning. */
  readBall(e, inn, free) {
    const { kind, off = null, ran = 0, short = 0, boundary = 0, overthrow = false, crossed = false, deliberate = false, noStroke = false, wicket = null } = e;
    if (!ALLOWED[kind]) fail('unknown_ball', 'Choose what kind of ball it was.');
    if (![ran, short].every((n) => Number.isInteger(n) && n >= 0) || ran > 20) fail('bad_runs', 'Runs must be a whole number.');
    if (short > ran) fail('bad_short', 'There can’t be more short runs than runs.');
    if (![0, 4, 6].includes(boundary)) fail('bad_boundary', 'A boundary is 4 or 6.');
    if (boundary === 6 && (off !== 'bat' || kind === 'wide' || overthrow)) fail('six_needs_bat', 'A six must come off the bat.'); // 19.6
    if (kind === 'wide' && ['bat', 'body'].includes(off)) fail('wide_was_hit', 'A ball that touched the bat or the batter isn’t a wide.'); // 22.4
    if (noStroke && off !== 'body') fail('bad_leg_byes', 'Only leg byes depend on playing a stroke.');
    if (inn.alone && wicket && wicket.out !== inn.facing) fail('not_batting', 'Only one batter is in.');
    if (deliberate && ![inn.facing, inn.other].includes(e.faces)) fail('need_facing', 'Ask the fielding captain who faces next.'); // 18.13
    if (wicket) {
      if (!waysOut(kind, free).includes(wicket.type)) fail('not_out_this_way', `Nobody can be out ${WAY[wicket.type] ?? 'that way'} ${free && kind === 'valid' ? 'on a free hit' : kind === 'wide' ? 'on a wide' : kind === 'noball' ? 'on a no-ball' : 'on this ball'}.`);
      if (![inn.facing, inn.other].includes(wicket.out)) fail('not_batting', `${this.name(wicket.out)} isn’t batting at this point.`);
      if (!['run out', 'obstructing'].includes(wicket.type) && wicket.out !== inn.facing) fail('striker_only', 'Only the batter facing can be out that way.');
      if (wicket.type === 'run out' && !['striker', 'bowler'].includes(wicket.end)) fail('need_end', 'Say at which end the wicket was broken.');
      if (boundary && !NO_RUNS.includes(wicket.type)) fail('dead_at_boundary', 'The ball was dead when it reached the boundary.');
      if (wicket.type === 'caught' && off !== 'bat') fail('not_hit', 'A catch must come off the bat.');
      if (wicket.type === 'lbw' && off === 'bat') fail('hit_first', 'It can’t be LBW if the ball hit the bat first.');
      if (wicket.prevented && !['new', 'other'].includes(wicket.faces)) fail('need_facing', 'Ask the fielding captain who faces next.'); // 18.13
    }
    const parity = (n) => n % 2 === 1;
    if (deliberate || noStroke || wicket?.prevented || NO_RUNS.includes(wicket?.type)) return { runs: 0, completed: 0, boundary: 0, turned: false, wicket };
    const ranOut = ran - short;
    if (boundary && !overthrow) return { runs: Math.max(boundary, ran + (crossed ? 1 : 0)), completed: ranOut, boundary, turned: false, wicket }; // 19.7; short runs ignored
    if (boundary) return { runs: 4 + ranOut + (crossed ? 1 : 0), completed: ranOut, boundary: 0, turned: parity(ran + (crossed ? 1 : 0)), wicket }; // 19.8
    if (ran > 0 && !off && kind !== 'wide') fail('need_off', 'Say whether the runs came off the bat.');
    return { runs: ranOut, completed: ranOut, boundary: 0, turned: parity(ran + (crossed ? 1 : 0)), wicket }; // 18.12
  }

  fall(e, inn, wicket, play, { striker, partner, bowler }) {
    const { type, out } = wicket;
    const stays = out === striker ? partner : striker;
    let gap; // the end the new batter comes to
    if (NO_RUNS.includes(type)) gap = 'facing'; // 18.11, even if they had crossed
    else if (type === 'run out') gap = wicket.end === 'striker' ? 'facing' : 'other';
    else if (wicket.prevented) gap = wicket.faces === 'new' ? 'facing' : 'other';
    else gap = (stays === striker) !== play.turned ? 'other' : 'facing'; // 18.12
    inn[gap] = null;
    inn[gap === 'facing' ? 'other' : 'facing'] = stays;
    const credited = BOWLERS.includes(type);
    if (credited) this.figures(inn, bowler).wickets += 1;
    this.dismiss(inn, out, { type, by: wicket.by ?? [], bowler: credited ? bowler : null });
    this.replaceOut(inn, e.next, e.agreed);
  }

  on_shot(e) { this.shots.set(e.ball, e); }

  score(inn) { return { runs: inn.runs, wickets: inn.wickets, overs: overs(inn) }; }

  // What everyone reads

  finish() {
    const { s } = this;
    for (const b of s.feed) {
      if (b.type !== 'ball') continue;
      const shot = this.shots.get(b.seq);
      b.shot = shot && canHaveShot(b) ? { touch: shot.touch, angle: shot.angle ?? null, sector: shot.sector ?? null, distance: shot.distance ?? null, exact: shot.angle != null, seq: shot.revised ?? shot.seq } : null;
    }
    for (const inn of s.innings) {
      inn.score = this.score(inn);
      inn.limit = this.limit;
      inn.yetToBat = [...this.people.values()].filter((p) => p.team === inn.batting && !p.gone && !p.cannotBat && !inn.batters.some((b) => b.id === p.id)).map((p) => p.id);
      for (const b of inn.bowlers) {
        const mine = inn.overs.filter((o) => o.bowlers.includes(b.id));
        const whole = mine.filter((o) => o.done && o.bowlers.length === 1);
        const loose = mine.filter((o) => !whole.includes(o)).reduce((n, o) => n + (o.by[b.id] ?? 0), 0);
        const full = whole.length + Math.floor(loose / 6);
        Object.assign(b, { overs: `${full}.${loose % 6}`, rate: full + (loose % 6) / 6, maidens: whole.filter((o) => !o.charged).length });
      }
      inn.bowlers = inn.bowlers.filter((b) => b.id === inn.bowler || inn.overs.some((o) => o.bowlers.includes(b.id) && o.balls));
    }
    const { inn } = this;
    s.people = Object.fromEntries(this.people);
    s.needs = s.status === 'live' ? (!inn.facing || (!inn.other && !inn.alone) ? 'batter' : !inn.bowler ? 'bowler' : null) : ['ready', 'break'].includes(s.status) ? 'start' : null;
    if (s.status === 'live') {
      s.waiting = this.waiting();
      s.bowling = [...this.people.values()].filter((p) => p.team === inn.bowling && !p.gone).map((p) => ({ id: p.id, barred: this.barred(p.id)?.[1] ?? null }));
      s.likely = [inn.overs.filter((o) => o.done).at(-2)?.bowlers.at(-1)].find((id) => id && !this.barred(id)) ?? null;
    }
    return s;
  }
}

const WAY = { bowled: 'bowled', caught: 'caught', lbw: 'LBW', stumped: 'stumped', 'hit wicket': 'hit wicket', 'hit twice': 'for hitting the ball twice', 'run out': 'run out', obstructing: 'for obstructing the field' };

/** Only a ball that may have met the bat has a direction. */
export function canHaveShot(b) {
  if (b.type !== 'ball' || ['wide', 'dead'].includes(b.kind) || b.extras.byes || b.extras.legByes) return false;
  return !b.wicket || ['caught', 'run out'].includes(b.wicket.type);
}
