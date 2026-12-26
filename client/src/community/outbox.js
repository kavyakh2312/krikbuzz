import { build, RuleError } from '../../../shared/community/engine.js';
import { SETTINGS } from '../../../shared/community/settings.js';

export const setupOf = (m) => ({ teams: m.teams, overs: m.overs, rules: m.rules, toss: m.toss });
const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Gives waiting events their new numbers after some are dropped, or after others got in first.
 * An event about a dropped one, such as the direction of a dropped ball, goes with it.
 */
export function renumber(items, base, { drop = [], to = base } = {}) {
  const gone = new Set(drop);
  const now = new Map();
  const out = [];
  items.forEach((x, i) => {
    const old = base + i + 1;
    const at = (seq) => (seq <= base ? seq : now.get(seq));
    const { event: e } = x;
    let event = e;
    if (e.type === 'shot') event = { ...e, ball: at(e.ball) };
    if (e.type === 'revise') {
      event = { ...e, changes: e.changes.map((c) => ({ ...c, target: at(c.target) })), ...(e.swap && { swap: { ...e.swap, from: at(e.swap.from) } }) };
    }
    const lost = event.type === 'shot' ? !event.ball : event.type === 'revise' && (event.changes.some((c) => !c.target) || (event.swap && !event.swap.from));
    if (gone.has(x.id) || lost) return;
    out.push({ ...x, event });
    now.set(old, to + out.length);
  });
  return out;
}

/**
 * Balls that are scored but not yet confirmed. They are kept on the phone and sent in
 * order. Each has an id made here, so sending one twice counts once. `base` is the last
 * confirmed number, so a waiting ball already knows the number it will get.
 */
export class Outbox {
  constructor({ id, live, user, api, store = globalThis.localStorage, timer = (fn, ms) => setTimeout(fn, ms) }) {
    Object.assign(this, { id, live, user, api, store, timer, key: `krikbuzz.scoring.${id}`, listeners: new Set(), tries: 0 });
    let saved = null;
    try { saved = JSON.parse(store.getItem(this.key)); } catch { /* storage blocked: the queue lasts as long as the page */ }
    if (saved?.user !== user) saved = null;
    this.view = { items: saved?.items ?? [], base: saved?.base ?? 0, problem: null, sending: false, stuck: false };
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };

  snapshot = () => this.view;

  #set(patch) {
    this.view = { ...this.view, ...patch };
    if (patch.items) {
      try {
        if (this.view.items.length) this.store.setItem(this.key, JSON.stringify({ user: this.user, base: this.view.base, items: this.view.items }));
        else this.store.removeItem(this.key);
      } catch { /* as above */ }
    }
    this.listeners.forEach((fn) => fn());
  }

  /** The confirmed events, then the waiting ones. */
  log(view = this.view, { events } = this.live.view) {
    if (!view.items.length) return events;
    return [...events.filter((e) => e.seq <= view.base), ...view.items.map((x, i) => ({ ...x.event, seq: view.base + i + 1, at: x.at }))];
  }

  /** Adds events and returns the number of the last. Throws a RuleError if they can't have happened. */
  push(...events) {
    const { view } = this;
    if (view.items.length + events.length > SETTINGS.heldBalls) throw new RuleError('too_many_waiting', `${view.items.length} are waiting to be sent. Find some signal before scoring more.`);
    const base = view.items.length ? view.base : this.live.last;
    const items = [...view.items, ...events.map((event) => ({ id: newId(), at: Date.now(), event }))];
    build(setupOf(this.live.view.match), this.log({ base, items }));
    this.#set({ base, items });
    this.flush();
    return base + items.length;
  }

  async flush() {
    const { view } = this;
    if (view.sending || view.problem || !view.items.length || this.closed) return;
    clearTimeout(this.waiting);
    this.#set({ sending: true });
    const batch = view.items.slice(0, 20);
    try {
      const { accepted, seq, refused } = await this.api(`/community/matches/${this.id}/events`, { method: 'POST', body: { base: view.base, events: batch.map(({ id, event }) => ({ id, event })) } });
      this.tries = 0;
      const seqs = new Map(accepted.map((a) => [a.id, a.seq]));
      const sent = batch.filter((x) => seqs.has(x.id));
      this.live.add(sent.map((x) => ({ ...x.event, seq: seqs.get(x.id), at: x.at })));
      this.#set({ sending: false, stuck: false, base: sent.length ? seqs.get(sent.at(-1).id) : view.base, items: this.view.items.filter((x) => !seqs.has(x.id)), problem: refused ? { kind: 'refused', message: refused.message } : null });
      if (this.live.last < seq) this.live.reload();
      this.flush();
    } catch (err) {
      const kind = { out_of_date: 'moved', not_scoring: 'taken' }[err.code] ?? { 400: 'refused', 401: 'login', 403: 'removed', 404: 'removed', 409: 'refused', 422: 'refused' }[err.status];
      this.#set({ sending: false, stuck: !kind, problem: kind ? { kind, message: err.message } : null });
      if (kind === 'moved') this.live.reload();
      if (kind) return;
      // No signal, or the server is busy: keep the balls and try again.
      this.waiting = this.timer(() => this.flush(), err.retryAfter ? err.retryAfter * 1000 : Math.min(15_000, 1500 * 2 ** this.tries));
      this.tries += 1;
    }
  }

  /** The signal is back, or the person has signed in again. */
  again() {
    this.tries = 0;
    if (['login', 'taken'].includes(this.view.problem?.kind)) this.#set({ problem: null });
    this.flush();
  }

  /** Checks what is waiting against the match as it stands. The first one that can't be right stops the queue. */
  #carryOn(items, base) {
    let problem = null;
    let kept = items;
    try { build(setupOf(this.live.view.match), this.log({ base, items })); } catch (err) {
      if (!(err instanceof RuleError)) throw err;
      const i = Math.max(0, (err.seq ?? base + 1) - base - 1);
      problem = { kind: 'refused', message: err.message, at: i };
      if (i > 0) kept = items; // those before it are fine and can go
    }
    this.#set({ items: kept, base, problem });
    this.flush();
  }

  /** The first refused event, and what waits behind it. */
  get refused() { return this.view.problem?.kind === 'refused' ? this.view.items[this.view.problem.at ?? 0] : null; }

  dropRefused() {
    const { items, base } = this.view;
    const { refused } = this;
    if (refused) this.#carryOn(renumber(items, base, { drop: [refused.id] }), base);
  }

  /** Puts a corrected event in place of the refused one. */
  fixRefused(event) {
    const { items, base } = this.view;
    const { refused } = this;
    if (refused) this.#carryOn(items.map((x) => (x === refused ? { ...x, id: newId(), event } : x)), base);
  }

  dropAll() { this.#set({ items: [], problem: null, stuck: false }); }

  /** The score moved on elsewhere: add what is waiting after it. */
  addAfter() {
    const { items, base } = this.view;
    const to = this.live.last;
    this.#carryOn(renumber(items, base, { to }), to);
  }

  close() { this.closed = true; clearTimeout(this.waiting); }

  open() { this.closed = false; this.flush(); }
}
