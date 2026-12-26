import { useEffect, useState, useSyncExternalStore } from 'react';
import { api, session } from '../services/api.js';

const KEEP = 6; // matches kept on the device
const cacheKey = (id) => `krikbuzz.friendly.${id}`;
const who = () => session.get()?.user?.id ?? null;
const attempt = (fn) => { try { return fn(); } catch { return null; } };

function readCache(id) {
  const saved = attempt(() => JSON.parse(localStorage.getItem(cacheKey(id))));
  return saved?.user === who() ? saved : null; // someone else may be signed in now
}
function writeCache(id, data) {
  attempt(() => {
    const list = (JSON.parse(localStorage.getItem('krikbuzz.friendlies')) ?? []).filter((x) => x !== id);
    list.slice(KEEP - 1).forEach((x) => localStorage.removeItem(cacheKey(x)));
    localStorage.setItem('krikbuzz.friendlies', JSON.stringify([id, ...list].slice(0, KEEP)));
    localStorage.setItem(cacheKey(id), JSON.stringify({ ...data, user: who(), savedAt: Date.now() }));
  });
}

/**
 * One friendly match, as the server has it: its details, and every event so far.
 * The last event's number is the only thing needed to carry on after a lost connection.
 */
export class LiveMatch {
  constructor(id) {
    this.id = id;
    this.view = { match: null, events: [], lines: [], status: 'connecting', error: null, savedAt: null, from: Infinity };
    this.listeners = new Set();
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };

  snapshot = () => this.view;

  #set(patch) {
    this.view = { ...this.view, ...patch };
    this.listeners.forEach((fn) => fn());
    if (!this.view.savedAt && this.view.match && (patch.events || patch.match || patch.lines)) {
      clearTimeout(this.saving);
      this.saving = setTimeout(() => writeCache(this.id, { match: this.view.match, events: this.view.events, lines: this.view.lines }), 300);
    }
  }

  get last() { return this.view.events.at(-1)?.seq ?? 0; }

  /** Events this device knows are stored, such as balls it has just sent. */
  add(events) {
    const next = [...this.view.events];
    for (const e of events) if (e.seq === (next.at(-1)?.seq ?? 0) + 1) next.push(e);
    if (next.length > this.view.events.length) this.#set({ events: next });
  }

  setMatch(match) { this.#set({ match }); }

  start() {
    this.stopped = false;
    this.tries = 0;
    const online = () => { this.tries = 0; if (!this.ws || this.ws.readyState > 1) this.#open(); };
    const offline = () => { this.#set({ status: 'offline' }); this.ws?.close(); };
    const visible = () => { if (document.visibilityState === 'visible') online(); };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    this.stop = () => {
      this.stopped = true;
      clearTimeout(this.timer);
      clearTimeout(this.quiet);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
      this.ws?.close();
      this.ws = null;
    };
    this.reload();
    return this.stop;
  }

  async reload() {
    this.loaded = false;
    await this.#open();
  }

  async #open() {
    if (this.stopped || this.opening) return;
    clearTimeout(this.timer);
    this.opening = true;
    try {
      if (!this.loaded) {
        const { match, events, lines } = await api(`/community/matches/${encodeURIComponent(this.id)}`);
        if (this.stopped) return;
        this.loaded = true;
        this.#set({ match, events, lines, error: null, savedAt: null });
      }
      this.#connect();
    } catch (error) {
      if (this.stopped) return;
      if (error.status === 404) {
        attempt(() => localStorage.removeItem(cacheKey(this.id)));
        this.#set({ match: null, events: [], error });
      } else {
        const saved = !this.view.match && readCache(this.id);
        this.#set({ error, ...(saved && { match: saved.match, events: saved.events, lines: saved.lines, savedAt: saved.savedAt }) });
        this.#again();
      }
    } finally { this.opening = false; }
  }

  #again() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.#set({ status: navigator.onLine ? 'reconnecting' : 'offline' });
    this.timer = setTimeout(() => this.#open(), Math.min(15_000, 600 * 2 ** this.tries) * (0.5 + Math.random() / 2));
    this.tries += 1;
  }

  /** Long silences are normal between balls, so ask before deciding the line is dead. */
  #listen() {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      if (this.ws?.readyState === 1) this.ws.send('{"type":"ping"}');
      this.quiet = setTimeout(() => this.ws?.close(), 5000);
    }, 20_000);
  }

  #connect() {
    this.ws?.close();
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/community`);
    this.ws = ws;
    this.#listen();
    ws.onopen = () => ws.send(JSON.stringify({ type: 'watch', matchId: this.id, since: this.last, token: session.get()?.token }));
    ws.onmessage = ({ data }) => {
      if (this.stopped || ws !== this.ws) return;
      const m = JSON.parse(data);
      this.#listen();
      if (m.type === 'hello') {
        if (m.seq < this.last) { this.loaded = false; ws.close(); return; } // the server's history was reset
        this.tries = 0;
        this.#set({ match: m.match, status: 'live', error: null, savedAt: null, from: m.seq });
      } else if (m.type === 'event') {
        if (m.event.seq <= this.last) return;
        if (m.event.seq !== this.last + 1) { this.loaded = false; ws.close(); return; }
        this.add([m.event]);
      } else if (m.type === 'match') this.#set({ match: m.match });
      else if (m.type === 'line') this.#set({ lines: [...this.view.lines.filter((l) => l.ball !== m.line.ball), m.line] });
      else if (m.type === 'gone') { this.loaded = false; }
    };
    ws.onclose = () => { if (ws === this.ws) { clearTimeout(this.quiet); this.#again(); } };
  }
}

export function useLiveMatch(id, userId) {
  const [live] = useState(() => new LiveMatch(id));
  useEffect(() => live.start(), [live, userId]);
  return [live, useSyncExternalStore(live.subscribe, live.snapshot)];
}
