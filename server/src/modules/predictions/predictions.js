import mongoose from 'mongoose';
import { z } from 'zod';
import { LeaderboardEntry, Match, OverResult, Prediction } from '../../database/models.js';
import { HttpError } from '../../common/errors.js';
import { overStatus } from '../cricket/engine.js';
import { getMatch } from '../matches/match.service.js';

export const BUCKETS = ['0-5', '6-10', '11+'];
export const predictionBody = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: z.enum(BUCKETS),
});

export const bucketFor = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for the one beside it, otherwise 0. */
export function pointsFor(bucket, runs) {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketFor(runs)));
  return [10, 3, 0][distance];
}

const view = (p) => ({
  id: String(p._id), innings: p.innings, over: p.over, loop: p.loop,
  bucket: p.bucket, status: p.status, runs: p.runs, points: p.points,
});
const locked = () => new HttpError(409, 'over_locked', 'That over has already started. Predict the next one.');

export class PredictionService {
  constructor({ bus, log }) {
    this.bus = bus;
    this.log = log;
  }

  async place(user, matchId, { innings, over, bucket }) {
    const { state } = await getMatch(matchId);
    const status = overStatus(state, innings, over);
    if (status === 'invalid') throw new HttpError(400, 'invalid_over', `This match has ${state.oversPerInnings} overs in each innings.`);
    if (status === 'locked') throw locked();

    const key = { matchId, loop: state.loop, innings, over, userId: user._id };
    // First somewhere for the points to go: settling only adds to a row that is there.
    await LeaderboardEntry.updateOne({ matchId, userId: user._id }, { $setOnInsert: { name: user.name } }, { upsert: true });
    let doc;
    try {
      doc = await Prediction.create({ ...key, bucket });
    } catch (err) {
      // The unique index decides, so ten parallel requests still leave one prediction.
      if (err.code === 11000) throw new HttpError(409, 'already_predicted', 'You have already predicted this over.');
      throw err;
    }
    // The over may have started while we were writing. Re-read the committed
    // state and withdraw a late entry; scoring is at least an over away.
    const after = await Match.findById(matchId).select('state').lean();
    if (after.state.loop !== key.loop || overStatus(after.state, innings, over) !== 'open') {
      await Prediction.deleteOne({ _id: doc._id, status: 'pending' });
      throw locked();
    }
    return view(doc);
  }

  async history(userId, matchId) {
    const rows = await Prediction.find({ userId, matchId }).sort({ createdAt: -1 }).limit(30).lean();
    return rows.map(view);
  }

  /** Score every finished over that is still unsettled. Safe to run twice, or after a crash. */
  async settle(matchId) {
    // Only overs whose last ball is visible: until then a fan could still be placing a prediction.
    const { seq } = await Match.findById(matchId).select('seq').lean();
    const pending = await OverResult.find({ matchId, settled: false, $or: [{ seq: { $lte: seq } }, { seq: null }] }).sort({ loop: 1, innings: 1, over: 1 }).limit(100).lean();
    for (const result of pending) await this.#settleOver(result);
    if (pending.length) {
      const { leaderboard } = await this.leaderboard(matchId, { limit: 10 });
      const last = pending.at(-1);
      this.bus.publish({ type: 'leaderboard', matchId, leaderboard, settled: { innings: last.innings, over: last.over, runs: last.runs, bucket: bucketFor(last.runs) } });
    }
    return pending.length;
  }

  async #settleOver(r) {
    const { matchId, loop, innings, over } = r;
    for (;;) {
      // Marking the prediction and adding its points commit together, so points can't be added twice.
      const n = await mongoose.connection.transaction(async (session) => {
        const batch = await Prediction.find({ matchId, loop, innings, over, status: 'pending' }).limit(500).session(session).lean();
        if (!batch.length) return 0;
        const now = Date.now();
        await Prediction.bulkWrite(batch.map((p) => ({
          updateOne: { filter: { _id: p._id, status: 'pending' }, update: { $set: { status: 'scored', runs: r.runs, points: pointsFor(p.bucket, r.runs) } } },
        })), { session });
        await LeaderboardEntry.bulkWrite(batch.map((p) => {
          const points = pointsFor(p.bucket, r.runs);
          return {
            updateOne: {
              filter: { matchId, userId: p.userId },
              update: { $inc: { points, exact: points === 10 ? 1 : 0, scored: 1 }, ...(points ? { $set: { lastPointsAt: now } } : {}) },
            },
          };
        }), { session });
        return batch.length;
      });
      if (n < 500) break;
    }
    // Overs that never started are void: no points, no penalty.
    if (r.inningsEnd) await Prediction.updateMany({ matchId, loop, innings, over: { $gt: over }, status: 'pending' }, { $set: { status: 'void' } });
    if (r.matchEnd) await Prediction.updateMany({ matchId, loop, innings: { $gt: innings }, status: 'pending' }, { $set: { status: 'void' } });
    await OverResult.updateOne({ _id: r._id }, { $set: { settled: true } });
  }

  /** Ties: more exact calls first, then whoever reached the total earlier. */
  async leaderboard(matchId, { limit = 50, offset = 0, userId } = {}) {
    const order = { points: -1, exact: -1, lastPointsAt: 1, _id: 1 };
    const [rows, total, mine] = await Promise.all([
      LeaderboardEntry.find({ matchId }).sort(order).skip(offset).limit(limit).lean(),
      LeaderboardEntry.countDocuments({ matchId }),
      userId ? LeaderboardEntry.findOne({ matchId, userId }).lean() : null,
    ]);
    const row = (e, rank) => ({ rank, userId: String(e.userId), name: e.name, points: e.points, exact: e.exact, scored: e.scored });
    let me = null;
    if (mine) {
      const ahead = await LeaderboardEntry.countDocuments({
        matchId,
        $or: [
          { points: { $gt: mine.points } },
          { points: mine.points, exact: { $gt: mine.exact } },
          { points: mine.points, exact: mine.exact, lastPointsAt: { $lt: mine.lastPointsAt } },
          { points: mine.points, exact: mine.exact, lastPointsAt: mine.lastPointsAt, _id: { $lt: mine._id } },
        ],
      });
      me = row(mine, ahead + 1);
    }
    return { leaderboard: rows.map((e, i) => row(e, offset + i + 1)), total, me };
  }
}
