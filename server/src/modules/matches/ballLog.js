import { Ball, Commentary } from '../../database/models.js';

export const toMessage = (doc) => ({ type: 'ball', matchId: doc.matchId, seq: doc.seq, ts: doc.ts, ...doc.data });

/** Balls after `after`, up to and including `upTo`, ascending, with any commentary attached. */
export async function readBalls(matchId, after, { upTo, limit = 500 } = {}) {
  const seq = { $gt: after };
  if (upTo !== undefined) seq.$lte = upTo;
  const docs = await Ball.find({ matchId, seq }).sort({ seq: 1 }).limit(limit).lean();
  if (!docs.length) return [];
  const lines = await Commentary.find({ matchId, seq: { $gte: docs[0].seq, $lte: docs.at(-1).seq } }).lean();
  const bySeq = new Map(lines.map((c) => [c.seq, c]));
  return docs.map((d) => {
    const m = toMessage(d);
    const c = bySeq.get(d.seq);
    if (c) m.commentary = { text: c.text, source: c.source };
    return m;
  });
}

/** The seq just before the first ball of a loop, for views that only want the current match. */
export async function loopStart(matchId, loop) {
  const first = await Ball.findOne({ matchId, loop }).sort({ seq: 1 }).select('seq').lean();
  return first ? first.seq - 1 : 0;
}

const PAGE = 500;
const SETTLED = 150; // balls this far back already have their commentary, so they no longer change
const MAX_PAGES = 100; // about 55 MB

/**
 * Replay source. Old balls never change, so each full page of 500 is read and
 * encoded once and shared by every fan replaying it, over REST or WebSocket.
 * Without this, 50 fans asking for a day of history each repeat the same work.
 */
export class ReplayCache {
  constructor() {
    this.pages = new Map();
  }

  /** Encoded balls after `after` up to `upTo`: at most one page, as [{ seq, raw }]. Throws rather than skip a ball. */
  async read(matchId, after, upTo) {
    const rows = await this.#page(matchId, after, upTo);
    if (after < upTo && rows.at(-1)?.seq !== after + rows.length) throw new Error(`ball log has a gap after ${after}`);
    return rows;
  }

  async #page(matchId, after, upTo) {
    const index = Math.floor(after / PAGE);
    const start = index * PAGE;
    if (start + PAGE > upTo - SETTLED) return encode(await readBalls(matchId, after, { upTo, limit: PAGE }));
    const key = `${matchId}:${index}`;
    let page = this.pages.get(key);
    if (page) this.pages.delete(key); // re-added below, which keeps the map in least-recently-used order
    else {
      page = readBalls(matchId, start, { upTo: start + PAGE, limit: PAGE }).then(encode);
      page.catch(() => this.pages.delete(key));
    }
    this.pages.set(key, page);
    if (this.pages.size > MAX_PAGES) this.pages.delete(this.pages.keys().next().value);
    const rows = await page;
    return after === start ? rows : rows.filter((r) => r.seq > after);
  }
}

const encode = (balls) => balls.map((b) => ({ seq: b.seq, raw: Buffer.from(JSON.stringify(b)) }));
