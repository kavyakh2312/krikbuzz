import { Ball, Commentary, InningsRecord, Match, OverResult } from '../../database/models.js';

const NOTICE_MS = 10 * 60_000;

/**
 * Deletes old balls, so a match that never ends fits in a small database.
 *
 * Balls go in two steps. `match.cleared.upTo` first says which ones are going, and from
 * then on readers start after them. Ten minutes later they are deleted, so nobody who is
 * still reading them finds a hole. The time is saved with the match, so a restart or a
 * second server keeps to it too.
 *
 * The latest balls always stay, whatever their age: they hold the match being played,
 * and everything the hub, the page and the AI look back at.
 */
export class Cleaner {
  constructor({ days, keepBalls = 1000, batch = 5000 }) {
    Object.assign(this, { ageMs: days * 86_400_000, keepBalls, batch });
    this.due = new Map();
  }

  async run(matchId, now = Date.now()) {
    if (!this.ageMs || now < (this.due.get(matchId) ?? 0)) return;
    const { seq, cleared } = await Match.findById(matchId).select('seq cleared').lean();
    const upTo = cleared?.upTo ?? 0;
    const noticeOver = (cleared?.at?.getTime() ?? 0) + NOTICE_MS;
    if (now < noticeOver) {
      this.due.set(matchId, noticeOver);
      return;
    }
    if (upTo) await remove(matchId, upTo);
    const next = await this.#oldUpTo(matchId, upTo, seq, now);
    if (next > upTo) await Match.updateOne({ _id: matchId }, { $set: { cleared: { upTo: next, at: new Date(now) } } });
    this.due.set(matchId, now + NOTICE_MS);
  }

  /** The last ball before the first one young enough to stay. Bounded, so a long backlog goes a piece at a time. */
  async #oldUpTo(matchId, upTo, seq, now) {
    const last = Math.min(upTo + this.batch, seq - this.keepBalls);
    if (last <= upTo) return upTo;
    const young = await Ball.findOne({ matchId, seq: { $gt: upTo, $lte: last }, ts: { $gte: now - this.ageMs } }).sort({ seq: 1 }).select('seq').lean();
    return young ? young.seq - 1 : last;
  }
}

/** Safe to repeat, so a crash halfway is finished by the next run. An over or innings still waiting for its job stays. */
async function remove(matchId, upTo) {
  const old = { matchId, seq: { $lte: upTo } };
  await Commentary.deleteMany(old);
  await OverResult.deleteMany({ ...old, settled: true });
  await InningsRecord.deleteMany({ ...old, summary: { $ne: null } });
  await Ball.deleteMany(old);
}
