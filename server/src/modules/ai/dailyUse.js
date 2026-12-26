import { Setting } from '../../database/models.js';

const pacific = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }); // Google's daily limit starts again at midnight there
const BACKGROUND = 0.7;

/**
 * Counts a day's AI requests, for every feature and every server together.
 *
 * Commentary and summaries ask all day by themselves. They would use up a free key's
 * requests in an hour or two, and leave none for the people using chat and Ask. So they
 * stop at 70% of the limit (`spare`). Chat and Ask are never stopped here: the AI service
 * has the last word on those.
 *
 * The count is in the database, because a restart gives no requests back.
 */
export class DailyUse {
  constructor({ limit, log, now = Date.now }) {
    Object.assign(this, { limit, log, now, day: null, used: 0, saved: Promise.resolve() });
  }

  get #key() {
    return `ai-requests ${this.day}`;
  }

  #turnPage() {
    const today = pacific.format(this.now());
    if (today !== this.day) Object.assign(this, { day: today, used: 0 });
  }

  async load() {
    this.#turnPage();
    this.used = (await Setting.findById(this.#key).lean())?.value ?? 0;
  }

  /** True while the features that ask by themselves may still do so today. */
  get spare() {
    this.#turnPage();
    return !this.limit || this.used < Math.floor(this.limit * BACKGROUND);
  }

  /** One more request. Counted here at once; saving it holds nobody up. */
  add() {
    this.#turnPage();
    this.used += 1;
    this.saved = this.#save(this.#key).catch((err) => this.log?.warn({ err: err.message }, 'AI request not counted in the database'));
  }

  async #save(key) {
    const { value } = await Setting.findOneAndUpdate({ _id: key }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' }).lean();
    if (key === this.#key) this.used = Math.max(this.used, value); // other servers count too
    if (value === 1) await Setting.deleteMany({ _id: { $regex: /^ai-requests /, $lt: key } });
  }
}
