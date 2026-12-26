import { WebSocketServer } from 'ws';
import { InningsRecord, Match } from '../database/models.js';
import { publicSummary } from '../modules/ai/summary.js';
import { chatSince } from '../modules/chat/chat.js';
import { readBalls } from '../modules/matches/ballLog.js';

const RING_SIZE = 600; // about 22 minutes of balls, so a reconnect storm never reaches MongoDB
const CHUNK = 50; // replayed balls sent to one fan before others get a turn
const BEFORE_CUT = 10_000; // news sent this long before Redis was lost may not have arrived either

/**
 * One room per match. Two invariants give every fan every ball, in order:
 *
 *  1. `room.lastSeq` only moves from N to N+1, synchronously with the broadcast
 *     of N+1. A gap from the bus is filled from the ball log first.
 *  2. A client has a cursor. It joins the live set only in a synchronous check
 *     that cursor === room.lastSeq, so no ball can slip between replay and live.
 */
export class Hub {
  constructor({ bus, log, replay, pollMs = 250, heartbeatMs = 25_000, maxBuffered = 1_000_000 }) {
    Object.assign(this, { bus, log, replay, maxBuffered });
    this.rooms = new Map();
    this.waiting = [];
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
    this.onMessage = (m) => (m.type === 'ball' ? this.#onBall(m) : this.#onEvent(m));
    bus.on('message', this.onMessage);
    this.onResumed = (since) => this.rooms.forEach((r) => this.#makeUp(r, since - BEFORE_CUT));
    bus.on('resumed', this.onResumed);
    // Safety net for a crash between commit and publish, or a Redis outage.
    this.poll = setInterval(() => this.rooms.forEach((r) => this.#catchUp(r)), pollMs);
    this.heartbeat = setInterval(() => this.#beat(), heartbeatMs);
    this.presence = setInterval(() => this.#presence(), 3000);
  }

  attach(server) {
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {});
      // A made-up address such as "//" can't be parsed, and an error thrown here would stop the server.
      const url = URL.canParse(req.url, 'http://localhost') ? new URL(req.url, 'http://localhost') : null;
      if (url?.pathname !== '/ws' || this.closing) return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.#join(ws, url.searchParams).catch((err) => {
          this.log.error({ err }, 'websocket join failed');
          ws.close(1011, 'try again');
        });
      });
    });
  }

  viewers(matchId) {
    return this.rooms.get(matchId)?.clients.size ?? 0;
  }

  async #room(matchId) {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = { matchId, clients: new Set(), lastSeq: null, cleared: 0, ring: [], told: new Set(), catching: null, shown: -1, emptySince: Date.now() };
      room.ready = (async () => {
        const m = await Match.findById(matchId).select('seq cleared').lean();
        if (!m) return false;
        room.cleared = m.cleared?.upTo ?? 0;
        const recent = await readBalls(matchId, Math.max(0, m.seq - RING_SIZE), { upTo: m.seq, limit: RING_SIZE });
        room.ring = recent.map((msg) => ({ msg, raw: JSON.stringify(msg) }));
        room.lastSeq = m.seq;
        return true;
      })();
      this.rooms.set(matchId, room);
      room.ready.then((ok) => ok || this.rooms.delete(matchId), () => this.rooms.delete(matchId));
    }
    return (await room.ready) ? room : null;
  }

  async #join(ws, params) {
    ws.on('error', () => {});
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', (raw) => {
      if (raw.toString().includes('"ping"')) ws.send('{"type":"pong"}');
    });
    const room = await this.#room(params.get('matchId') ?? '');
    if (!room) return ws.close(4404, 'match not found');
    if (ws.readyState !== ws.OPEN) return undefined;

    const given = params.get('since');
    const since = given === null || given === '' ? NaN : Number(given);
    const client = { ws, cursor: null, live: false };
    room.clients.add(client);
    ws.on('close', () => {
      room.clients.delete(client);
      room.emptySince = Date.now();
    });

    // A fan ahead of this room usually comes from an instance that heard of the
    // latest balls first. Look them up, or we would rewind and repeat them.
    if (since > room.lastSeq) {
      await room.catching; // may have started before their last ball
      await this.#catchUp(room);
    }
    if (!Number.isFinite(since)) client.cursor = room.lastSeq;
    // Balls the clean-up has taken can't be replayed. `replayFrom` tells the fan where the history starts instead.
    else client.cursor = Math.min(Math.max(room.cleared, Math.floor(since)), room.lastSeq);
    ws.send(JSON.stringify({ type: 'welcome', matchId: room.matchId, lastSeq: room.lastSeq, replayFrom: client.cursor }));
    return this.#replay(room, client);
  }

  /**
   * One replaying fan sends one chunk per event-loop turn, however many are
   * waiting. A live ball needs several turns to commit, so if every replaying
   * fan sent in each turn, a crowd catching up would slow the live match.
   */
  #replayTurn() {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      if (this.waiting.length === 1) setImmediate(this.nextTurn);
    });
  }

  nextTurn = () => {
    this.waiting[0]();
    this.waiting.shift();
    if (this.waiting.length) setImmediate(this.nextTurn);
  };

  /** Send history until the client has caught up, then flip it to live. */
  async #replay(room, client) {
    const { ws } = client;
    while (ws.readyState === ws.OPEN) {
      if (client.cursor >= room.lastSeq) {
        client.live = true; // same tick as the check, so no ball can land in between
        return;
      }
      const first = room.ring[0]?.msg.seq;
      const page = first !== undefined && client.cursor >= first - 1
        ? room.ring.slice(client.cursor + 1 - first).map(({ msg, raw }) => ({ seq: msg.seq, raw }))
        : await this.replay.read(room.matchId, client.cursor, room.lastSeq);
      for (let i = 0; i < page.length && ws.readyState === ws.OPEN; i += CHUNK) {
        for (const { seq, raw } of page.slice(i, i + CHUNK)) {
          ws.send(raw, { binary: false });
          client.cursor = seq;
        }
        await this.#replayTurn();
        while (ws.bufferedAmount > 256_000 && ws.readyState === ws.OPEN) await new Promise((r) => { setTimeout(r, 20); });
      }
    }
  }

  #onBall(msg) {
    const room = this.rooms.get(msg.matchId);
    if (!room || room.lastSeq === null || msg.seq <= room.lastSeq) return;
    if (msg.seq === room.lastSeq + 1) this.#commit(room, msg);
    else this.#catchUp(room);
  }

  #commit(room, msg) {
    if (msg.seq !== room.lastSeq + 1) return;
    const raw = JSON.stringify(msg); // serialised once, whatever the crowd
    room.ring.push({ msg, raw });
    if (room.ring.length > RING_SIZE) room.ring.shift();
    room.lastSeq = msg.seq;
    for (const c of room.clients) {
      if (c.live && this.#send(c, raw)) c.cursor = msg.seq;
    }
  }

  #catchUp(room) {
    if (room.lastSeq === null) return undefined;
    // Forget a room nobody has watched for a while; the next visitor reloads it.
    if (!room.clients.size && Date.now() - room.emptySince > 30_000) {
      this.rooms.delete(room.matchId);
      return undefined;
    }
    room.catching ??= Match.findById(room.matchId).select('seq cleared').lean()
      // A ball past match.seq isn't official yet: predictions on it are still open.
      .then(({ seq, cleared }) => {
        room.cleared = cleared?.upTo ?? 0;
        return seq > room.lastSeq ? readBalls(room.matchId, room.lastSeq, { upTo: seq }) : [];
      })
      .then((balls) => balls.forEach((m) => this.#commit(room, m)))
      .catch((err) => this.log.warn({ err: err.message }, 'ball log poll failed'))
      .finally(() => { room.catching = null; });
    return room.catching;
  }

  #onEvent(msg) {
    const room = this.rooms.get(msg.matchId);
    if (!room) return;
    // Looked up after an outage, a message can still arrive by itself: Redis clients keep unsent ones for seconds.
    const once = msg.type === 'commentary' ? `${msg.ballSeq} ${msg.text}` : msg.message?.id ?? msg.summary?.seq;
    if (once !== undefined) {
      if (room.told.has(once)) return;
      room.told.add(once);
      if (room.told.size > 1000) room.told.delete(room.told.values().next().value);
    }
    if (msg.type === 'commentary') {
      const e = room.ring[msg.ballSeq - (room.ring[0]?.msg.seq ?? 0)];
      if (e?.msg.seq === msg.ballSeq) {
        e.msg = { ...e.msg, commentary: { text: msg.text, source: msg.source } };
        e.raw = JSON.stringify(e.msg);
      }
    }
    const raw = JSON.stringify(msg);
    for (const c of room.clients) this.#send(c, raw);
  }

  /**
   * Redis was away, so what other instances announced meanwhile never arrived here. The
   * balls came from the log. This finds the rest: chat, commentary and innings summaries.
   */
  async #makeUp(room, since) {
    const { matchId } = room;
    try {
      await room.ready;
      const first = room.ring.find(({ msg }) => msg.ts >= since - 30_000)?.msg.seq ?? room.lastSeq + 1; // an AI line can follow its ball by some seconds
      const [chats, balls, innings] = await Promise.all([
        chatSince(matchId, since),
        readBalls(matchId, first - 1, { upTo: room.lastSeq, limit: RING_SIZE }),
        InningsRecord.find({ matchId, seq: { $gte: first }, summary: { $ne: null } }).sort({ seq: 1 }).lean(),
      ]);
      for (const message of chats) this.#onEvent({ type: 'chat', matchId, message });
      for (const { seq, commentary: line } of balls) {
        const here = room.ring[seq - room.ring[0].msg.seq]?.msg;
        if (line && here && here.commentary?.text !== line.text) this.#onEvent({ type: 'commentary', matchId, ballSeq: seq, ...line });
      }
      for (const r of innings) this.#onEvent({ type: 'innings_summary', matchId, summary: publicSummary(r) });
    } catch (err) {
      this.log.warn({ err: err.message }, 'could not look up what was missed while Redis was away');
    }
  }

  /** A fan too slow to drain is cut off; it reconnects with its last seq and loses nothing. */
  #send(client, raw) {
    const { ws } = client;
    if (ws.readyState !== ws.OPEN) return false;
    if (ws.bufferedAmount > this.maxBuffered) {
      client.live = false;
      ws.terminate();
      return false;
    }
    ws.send(raw);
    return true;
  }

  #beat() {
    for (const ws of this.wss.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }

  #presence() {
    for (const room of this.rooms.values()) {
      if (room.clients.size === room.shown) continue;
      room.shown = room.clients.size;
      this.#onEvent({ type: 'presence', matchId: room.matchId, viewers: room.shown });
    }
  }

  close() {
    this.closing = true;
    [this.poll, this.heartbeat, this.presence].forEach(clearInterval);
    this.bus.off('message', this.onMessage);
    this.bus.off('resumed', this.onResumed);
    for (const ws of this.wss.clients) ws.close(1001, 'server restarting');
    setTimeout(() => this.wss.clients.forEach((ws) => ws.terminate()), 1000).unref();
  }
}
