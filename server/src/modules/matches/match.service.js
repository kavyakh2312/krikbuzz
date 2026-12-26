import { Ball, InningsRecord, Match, OverResult } from '../../database/models.js';
import { HttpError } from '../../common/errors.js';
import { applyDelivery, createMatchState, currentInnings, nextOver, runRate, scoreOf } from '../cricket/engine.js';
import { generateDelivery } from '../cricket/generator.js';
import { DEMO_TEAMS } from '../cricket/teams.js';
import { toMessage } from './ballLog.js';

const MAJORITY = { writeConcern: { w: 'majority' } };

export async function ensureMatch(id = 'demo', { teams = DEMO_TEAMS, oversPerInnings = 20, title, venue = 'Amber Road Oval, Jaipur' } = {}) {
  await Match.updateOne(
    { _id: id },
    { $setOnInsert: { title: title ?? `${teams[0].name} v ${teams[1].name}`, venue, seq: 0, state: createMatchState(teams, { oversPerInnings }) } },
    { upsert: true },
  );
}

export async function getMatch(id) {
  const match = typeof id === 'string' && id.length <= 64 ? await Match.findById(id).lean() : null;
  if (!match) throw new HttpError(404, 'match_not_found', 'There is no match with that id.');
  return match;
}

export class MatchService {
  constructor({ bus, log }) {
    this.bus = bus;
    this.log = log;
    this.queues = new Map();
  }

  /**
   * The only way a ball enters the system; the simulator and the admin
   * endpoint both use it. Calls for one match queue up in this process, and the
   * seq compare-and-set protects against any other process.
   */
  bowl(matchId, options = {}) {
    const run = (this.queues.get(matchId) ?? Promise.resolve()).then(() => this.#bowl(matchId, options));
    this.queues.set(matchId, run.catch(() => {}));
    return run;
  }

  /**
   * Inserting the ball decides it: the unique (matchId, seq) index lets one
   * writer win. The match then moves to that seq, which makes the ball visible.
   * If a writer dies in between, the next one finishes its ball from the stored
   * delivery. There is no transaction on purpose: one left open by a killed
   * process kept the match locked for over a minute.
   */
  async #bowl(matchId, { force, random, delivery, runner } = {}) {
    // By time, not by count: a loser starts the next race behind, so it can lose
    // many in a row to a rival's burst. Each loss is still a ball bowled.
    const giveUp = Date.now() + 10_000;
    while (Date.now() < giveUp) {
      const match = await getMatch(matchId);
      // A simulator bowls only while it is in charge, or to take over from this exact seq.
      if (runner && (runner.after === undefined ? match.bowler !== runner.id : match.seq !== runner.after)) return null;
      const { state: saved } = match;
      const before = saved.complete
        ? createMatchState(saved.teams, { oversPerInnings: saved.oversPerInnings, loop: saved.loop + 1 })
        : saved;
      let next = delivery ?? generateDelivery(before, { force, random });
      let { state, ball } = applyDelivery(before, next);
      const seq = match.seq + 1;
      let doc = { matchId, seq, loop: ball.loop, innings: ball.innings, over: ball.over, ts: Date.now(), data: ball, delivery: next };
      let mine = true;
      try {
        await Ball.create([doc], MAJORITY);
      } catch (err) {
        if (err.code !== 11000) throw err;
        mine = false;
        doc = await Ball.findOne({ matchId, seq }).lean();
        next = doc.delivery;
        ({ state, ball } = applyDelivery(before, next));
      }
      const moved = await this.#advance(match, state, doc, runner?.id);
      const message = toMessage(doc);
      if (moved) this.bus.publish(message); // whoever moved the match publishes, once
      if (runner) return moved ? message : null;
      if (mine) return message;
      this.log?.debug({ matchId, seq }, 'another writer took this seq; retrying from the new state');
    }
    throw new Error('too many rival writers');
  }

  /** Record what the ball finished, then move the match to it. Safe to repeat. */
  async #advance(match, state, { matchId, loop, innings, over, seq, data: ball }, bowler) {
    const once = (Model, key, rest) => Model.updateOne(key, { $setOnInsert: rest }, { upsert: true, ...MAJORITY })
      .catch((err) => { if (err.code !== 11000) throw err; });
    if (ball.overComplete || ball.inningsComplete) {
      await once(OverResult, { matchId, loop, innings, over }, {
        seq, runs: ball.overRuns, wickets: ball.overWickets, inningsEnd: ball.inningsComplete, matchEnd: ball.matchComplete,
      });
    }
    if (ball.inningsComplete) {
      await once(InningsRecord, { matchId, loop, innings }, { seq, result: ball.result, card: publicInnings(state, state.innings[innings - 1]) });
    }
    const r = await Match.updateOne(
      { _id: matchId, seq: match.seq },
      { $set: { seq, state, ...(bowler && { bowler }) }, $currentDate: { beatAt: true } },
      MAJORITY,
    );
    return r.modifiedCount === 1;
  }

  /** Who is bowling, and how long since the last ball by MongoDB's clock, so server clock drift doesn't matter. */
  async pulse(matchId) {
    const [p] = await Match.aggregate([
      { $match: { _id: matchId } },
      { $project: { seq: 1, bowler: 1, age: { $subtract: ['$$NOW', '$beatAt'] }, midOver: { $last: '$state.innings.over.started' } } },
    ]);
    return { seq: p.seq, bowler: p.bowler ?? null, age: p.age ?? Infinity, midOver: Boolean(p.midOver) };
  }

  /** Step down cleanly, so a standby need not wait to be sure we are gone. */
  async release(matchId, bowler) {
    await Match.updateOne({ _id: matchId, bowler }, { $unset: { bowler: 1 } });
  }
}

export function publicInnings(state, inn) {
  return {
    number: inn.number,
    ...scoreOf(state, inn),
    ended: inn.ended,
    extras: inn.extras,
    batters: inn.batters,
    yetToBat: state.teams.find((t) => t.id === inn.teamId).players.slice(inn.batters.length).map((p) => p.name),
    bowlers: inn.bowlers.map((b) => ({ ...b, economy: runRate(b.runs, b.balls) })),
    overs: inn.overs,
    partnership: inn.partnership,
    partnerships: inn.partnerships,
    fallOfWickets: inn.fallOfWickets,
  };
}

export function publicMatch(match) {
  const { state } = match;
  const inn = currentInnings(state);
  return {
    id: match._id,
    title: match.title,
    venue: match.venue,
    status: 'live',
    format: `T${state.oversPerInnings}`,
    seq: match.seq,
    loop: state.loop,
    innings: state.current,
    teams: state.teams.map(({ id, name, short, color }) => ({ id, name, short, color })),
    score: scoreOf(state),
    firstInnings: state.current === 2 ? scoreOf(state, state.innings[0]) : null,
    crease: { strikerId: inn.strikerId, nonStrikerId: inn.nonStrikerId },
    nextPrediction: nextOver(state),
    result: state.result,
  };
}

export const publicMatchDetail = (match) => ({
  ...publicMatch(match),
  scorecard: match.state.innings.map((i) => publicInnings(match.state, i)),
});
