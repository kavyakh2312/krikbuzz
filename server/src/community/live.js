import { WebSocketServer } from 'ws';
import { canSee, publicEvent } from './service.js';

/**
 * Live updates for friendly matches, at an address of their own: /ws/community.
 *
 * The first message says which match, the last event the viewer has, and who they are.
 * Each viewer has a cursor and is sent what follows it, in order, from the stored list.
 * News on the bus only says "look again", so losing one loses nothing.
 */
export class CommunityLive {
  constructor({ service, auth, bus, log, pollMs = 4000, heartbeatMs = 25_000 }) {
    Object.assign(this, { service, auth, bus, log });
    this.rooms = new Map(); // matchId -> viewers
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
    this.onNews = (m) => this.#news(m);
    bus.on('message', this.onNews);
    this.onResumed = () => this.rooms.forEach((room, id) => { this.#recheck(id, room); this.#lines(id, room); });
    bus.on('resumed', this.onResumed);
    this.poll = setInterval(() => this.rooms.forEach((room, id) => {
      room.forEach((c) => this.#pump(c));
      if (bus.cutAt) this.#recheck(id, room); // nobody can tell us that someone was removed
    }), pollMs);
    this.heartbeat = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (!ws.alive) ws.terminate();
        else { ws.alive = false; ws.ping(); }
      }
    }, heartbeatMs);
  }

  accept(req, socket, head) {
    socket.on('error', () => {});
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const c = { ws, matchId: null, user: null, cursor: null, busy: Promise.resolve() };
      ws.alive = true;
      ws.on('error', () => {});
      ws.on('pong', () => { ws.alive = true; });
      const late = setTimeout(() => ws.close(4400, 'say which match'), 10_000);
      ws.on('close', () => { clearTimeout(late); this.#leave(c); });
      ws.on('message', (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        if (m?.type === 'ping') ws.send('{"type":"pong"}');
        else if (m?.type === 'watch' && !c.asked) {
          c.asked = true;
          clearTimeout(late);
          this.#watch(c, m).catch((err) => { this.log.error({ err }, 'community watch failed'); ws.close(1011, 'try again'); });
        }
      });
    });
  }

  async #who(token) {
    if (typeof token !== 'string' || !token) return null;
    const req = { get: () => `Bearer ${token}` };
    await this.auth.optional(req, null, () => {});
    return req.user;
  }

  async #watch(c, { matchId, since, token }) {
    c.user = await this.#who(token);
    const m = await this.service.see(String(matchId), c.user).catch(() => null);
    if (!m) { c.ws.close(4404, 'match not found'); return; }
    if (c.ws.readyState !== c.ws.OPEN) return;
    c.matchId = m._id;
    const from = Number.isInteger(since) && since >= 0 ? since : 0;
    const head = (await this.service.events(m._id)).at(-1)?.seq ?? 0;
    c.cursor = Math.min(from, head);
    c.ws.send(JSON.stringify({ type: 'hello', seq: head, match: this.service.view(m, c.user) }));
    if (!this.rooms.has(m._id)) this.rooms.set(m._id, new Set());
    this.rooms.get(m._id).add(c);
    this.#pump(c);
  }

  #leave(c) {
    const room = this.rooms.get(c.matchId);
    if (!room) return;
    room.delete(c);
    if (!room.size) this.rooms.delete(c.matchId);
  }

  /** Sends everything after the viewer's cursor. One at a time for each viewer, so order holds. */
  #pump(c) {
    c.busy = c.busy.then(async () => {
      if (c.ws.readyState !== c.ws.OPEN) return;
      const events = (await this.service.events(c.matchId)).filter((e) => e.seq > c.cursor);
      for (const e of events) {
        if (c.ws.bufferedAmount > 1_000_000) { c.ws.terminate(); return; } // too slow: it reconnects with its last number
        c.ws.send(JSON.stringify({ type: 'event', event: publicEvent(e) }));
        c.cursor = e.seq;
      }
    }).catch((err) => this.log.warn({ err: err.message }, 'community viewer update failed'));
  }

  #news(m) {
    const room = this.rooms.get(m.matchId);
    if (!room) return;
    if (m.type === 'line') { for (const c of room) this.#send(c, { type: 'line', line: m.line }); return; }
    if (m.type === 'match' || m.type === 'access') { this.#recheck(m.matchId, room); return; }
    room.forEach((c) => this.#pump(c));
  }

  /** The match or its people changed: send each viewer their own view, or close the door. */
  async #recheck(id, room) {
    const m = await this.service.models.Match.findById(id).lean().catch(() => undefined);
    if (m === undefined) return;
    for (const c of [...room]) {
      if (!m || !canSee(m, c.user)) {
        this.#send(c, { type: 'gone' });
        c.ws.close(4403, 'no longer available');
        this.#leave(c);
      } else this.#send(c, { type: 'match', match: this.service.view(m, c.user) });
    }
  }

  /** After Redis was away: the AI lines that other instances wrote meanwhile. Viewers put each on its ball. */
  async #lines(id, room) {
    const lines = await this.service.lines(id).catch(() => []);
    for (const line of lines) for (const c of room) this.#send(c, { type: 'line', line });
  }

  #send(c, message) { if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(message)); }

  close() {
    [this.poll, this.heartbeat].forEach(clearInterval);
    this.bus.off('message', this.onNews);
    this.bus.off('resumed', this.onResumed);
    for (const ws of this.wss.clients) ws.close(1001, 'server restarting');
    setTimeout(() => this.wss.clients.forEach((ws) => ws.terminate()), 1000).unref();
  }
}
