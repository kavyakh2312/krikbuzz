import { describe, expect, it } from 'vitest';
import { Outbox, renumber } from '../../../client/src/community/outbox.js';
import { build } from '../../../shared/community/engine.js';
import { setup } from '../community.js';

const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };
const START = { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' };
const ball = (ran = 0, extra = {}) => ({ type: 'ball', kind: 'valid', off: ran ? 'bat' : null, ran, ...extra });
const err = (status, code, message = code) => Object.assign(new Error(message), { status, code });
const settle = () => new Promise((r) => { setTimeout(r); });

/** A server that keeps a list the way the real one does, and can lose its signal. */
function world({ store = box(), user = 'me' } = {}) {
  const w = { stored: [], up: true, lose: false, calls: 0, refuse: null, timers: [] };
  const live = {
    view: { match: setup(3), events: [] },
    get last() { return this.view.events.at(-1)?.seq ?? 0; },
    add(events) { const next = [...this.view.events]; for (const e of events) if (e.seq === (next.at(-1)?.seq ?? 0) + 1) next.push(e); this.view = { ...this.view, events: next }; },
    reload() { this.view = { ...this.view, events: w.stored.map(({ id, ...e }) => e) }; },
  };
  const api = async (_path, { body }) => {
    w.calls += 1;
    await null;
    if (!w.up) throw err(0, 'offline');
    if (w.fail) throw w.fail;
    const accepted = [];
    let refused;
    const ids = new Set(body.events.map((x) => x.id));
    if (w.stored.some((e) => e.seq > body.base && !ids.has(e.id))) throw err(409, 'out_of_date');
    for (const { id, event } of body.events) {
      const have = w.stored.find((e) => e.id === id);
      if (have) { accepted.push({ id, seq: have.seq }); continue; }
      if (w.refuse?.(event)) { refused = { message: 'No' }; break; }
      w.stored.push({ ...event, id, seq: w.stored.length + 1 });
      accepted.push({ id, seq: w.stored.length });
    }
    if (w.lose) { w.lose = false; throw err(0, 'offline'); } // stored, but the answer never arrived
    if (refused && !accepted.length) throw err(422, 'refused', 'No');
    return { accepted, seq: w.stored.length, refused };
  };
  const make = () => new Outbox({ id: 'm', live, user, api, store, timer: (fn) => { w.timers.push(fn); return 0; } });
  return { w, live, store, make, out: make() };
}
const runs = (o) => build(setup(3), o.log()).innings[0].runs;

describe('balls waiting on the phone', () => {
  it('shows a ball at once and sends it', async () => {
    const { w, out } = world();
    out.push(START);
    out.push(ball(1));
    expect(runs(out)).toBe(1);
    await settle();
    expect(w.stored).toHaveLength(2);
    expect(out.view.items).toEqual([]);
    expect(runs(out)).toBe(1);
  });

  it('keeps scoring without signal, survives closing the page, and sends in order', async () => {
    const { w, out, make, store } = world();
    out.push(START);
    await settle();
    w.up = false;
    const seq = out.push(ball(4));
    out.push({ type: 'shot', ball: seq, touch: 'hit', sector: 1 });
    out.push(ball(1));
    await settle();
    expect(out.view).toMatchObject({ stuck: true, problem: null });
    expect(out.view.items).toHaveLength(3);
    expect(runs(out)).toBe(5);
    const again = make(); // the page was closed and opened again
    expect(again.view.items).toHaveLength(3);
    w.up = true;
    again.again();
    await settle();
    expect(w.stored.map((e) => e.type)).toEqual(['start', 'ball', 'shot', 'ball']);
    expect(w.stored[2].ball).toBe(2);
    expect(store.m.size).toBe(0);
  });

  it('a lost answer doesn’t count the ball twice', async () => {
    const { w, out } = world();
    out.push(START);
    await settle();
    w.lose = true;
    out.push(ball(2));
    await settle();
    expect(out.view.items).toHaveLength(1);
    out.push(ball(1));
    w.timers.at(-1)();
    await settle();
    expect(w.stored).toHaveLength(3);
    expect(runs(out)).toBe(3);
  });

  it('refuses here what can’t happen, and keeps the queue as it was', async () => {
    const { out } = world();
    out.push(START);
    expect(() => out.push(ball(1, { striker: 'b2' }))).toThrow(/isn’t batting/);
    expect(out.view.items).toHaveLength(1);
  });

  it('stops at a ball the server refuses; the ones after it wait', async () => {
    const { w, out } = world();
    out.push(START);
    await settle();
    w.up = false;
    out.push(ball(1));
    const bad = out.push(ball(3));
    out.push({ type: 'shot', ball: bad, touch: 'hit', sector: 2 });
    out.push(ball(0));
    await settle();
    w.up = true;
    w.refuse = (e) => e.ran === 3;
    out.again();
    await settle();
    expect(out.view.problem.kind).toBe('refused');
    expect(out.refused.event.ran).toBe(3);
    expect(out.view.items).toHaveLength(3);
    out.dropRefused();
    await settle();
    expect(w.stored.map((e) => e.type)).toEqual(['start', 'ball', 'ball']); // its direction went with it
    expect(out.view).toMatchObject({ items: [], problem: null });
  });

  it('a refused ball can be put right', async () => {
    const { w, out } = world();
    w.refuse = (e) => e.ran === 3;
    out.push(START);
    out.push(ball(3));
    await settle();
    out.fixRefused(ball(2));
    await settle();
    expect(w.stored.map((e) => e.ran)).toEqual([undefined, 2]);
  });

  it('when someone else scored first, nothing is sent until the scorer decides', async () => {
    const { w, out } = world();
    out.push(START);
    await settle();
    w.stored.push({ ...ball(6), id: 'other', seq: 2 });
    const seq = out.push(ball(1));
    out.push({ type: 'shot', ball: seq, touch: 'hit', sector: 0 });
    await settle();
    expect(out.view.problem.kind).toBe('moved');
    expect(w.stored).toHaveLength(2);
    out.addAfter();
    await settle();
    expect(w.stored.map((e) => e.type)).toEqual(['start', 'ball', 'ball', 'shot']);
    expect(w.stored[3].ball).toBe(3);
  });

  it('waits for the sign-in and for the scoring to come back', async () => {
    for (const [fail, kind] of [[err(401, 'unauthorized'), 'login'], [err(409, 'not_scoring'), 'taken']]) {
      const { w, out } = world();
      w.fail = fail;
      out.push(START);
      await settle();
      expect(out.view.problem.kind).toBe(kind);
      w.fail = null;
      out.again();
      await settle();
      expect(w.stored).toHaveLength(1);
    }
  });

  it('is one person’s, and holds no more than its limit', async () => {
    const { w, out, store } = world();
    w.up = false;
    out.push(START);
    for (let i = 0; i < 59; i += 1) out.push(ball(0, { kind: 'wide', off: undefined, ran: 0 }));
    expect(() => out.push(ball(0))).toThrow(/60 are waiting/);
    expect(world({ store, user: 'someone else' }).out.view.items).toEqual([]);
  });

  it('gives waiting corrections the right numbers', () => {
    const items = [ball(1), ball(2), { type: 'revise', changes: [{ target: 11, event: null }] }, { type: 'revise', changes: [{ target: 4, event: null }] }].map((event, i) => ({ id: `i${i}`, event }));
    expect(renumber(items, 10, { to: 12 })[2].event.changes[0].target).toBe(13);
    expect(renumber(items, 10, { drop: ['i0'] }).map((x) => x.id)).toEqual(['i1', 'i3']);
    expect(renumber(items, 10, { drop: ['i1'] })[1].event.changes[0].target).toBe(11);
  });
});
