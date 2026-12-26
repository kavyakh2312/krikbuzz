import { useCallback, useEffect, useReducer, useRef } from 'react';
import { api } from '../services/api.js';
import { applyBall, atBreak, startOver } from '../utils/match.js';

const FEED = 300;
const cacheKey = (id) => `krikbuzz.match.${id}`;
const readCache = (id) => { try { return JSON.parse(localStorage.getItem(cacheKey(id))); } catch { return null; } };

// `trail` is the match after each of the last few balls, so the stage can hold the score until a result is clear.
// `liveFrom` is the server's latest ball when we connected: anything after it was bowled while we watched.
const init = { match: null, balls: [], trail: [], liveFrom: Infinity, status: 'connecting', viewers: null, error: null, savedAt: null, chat: [], chatState: 'loading', settled: null, summaries: [] };

function reduce(s, a) {
  switch (a.type) {
    case 'cache': return s.match ? s : { ...s, match: a.match, balls: a.balls, savedAt: a.savedAt };
    case 'load': {
      const balls = a.balls ?? s.balls;
      const match = atBreak(balls.reduce(applyBall, a.match), balls.at(-1));
      return { ...s, balls, match, trail: [...s.trail.filter((x) => x.seq < match.seq), match].slice(-4), error: null, savedAt: null };
    }
    case 'ball': {
      const last = s.balls.at(-1)?.seq ?? 0;
      if (a.ball.seq <= last) return s;
      const match = applyBall(s.match, a.ball);
      return { ...s, balls: [...s.balls, a.ball].slice(-FEED), match, trail: [...s.trail.filter((x) => x.seq < match.seq), match].slice(-4) };
    }
    case 'commentary': return { ...s, balls: s.balls.map((b) => (b.seq === a.m.ballSeq ? { ...b, commentary: { text: a.m.text, source: a.m.source } } : b)) };
    case 'chat': return s.chat.some((m) => m.id === a.message.id) ? s : { ...s, chat: [...s.chat, a.message].slice(-200) };
    case 'chatHistory': return { ...s, chat: a.messages, chatState: 'ready' };
    case 'chatFailed': return s.chatState === 'ready' ? s : { ...s, chatState: 'failed' };
    case 'summary': return { ...s, summaries: [a.summary, ...s.summaries.filter((x) => x.seq !== a.summary.seq)].slice(0, 4) };
    case 'status': return { ...s, status: a.status };
    case 'error': return { ...s, error: a.error };
    default: return { ...s, ...a.patch };
  }
}

/**
 * Snapshot over HTTP, then balls over one WebSocket. The last seq seen is the
 * only resume state: every reconnect asks for `since=<last seq>`, and any gap
 * forces a reconnect, so the feed can't silently skip a ball.
 */
export function useMatch(id) {
  const [state, dispatch] = useReducer(reduce, init);
  const last = useRef(0);
  const reload = useRef(() => {});
  const reloadChat = useRef(() => {});

  useEffect(() => {
    let ws;
    let timer;
    let refreshTimer;
    let silence;
    let tries = 0;
    let stopped = false;
    let loaded = false;

    const cached = readCache(id);
    if (cached) dispatch({ type: 'cache', ...cached });

    const retry = () => {
      if (stopped) return;
      clearTimeout(timer);
      dispatch({ type: 'status', status: navigator.onLine ? 'reconnecting' : 'offline' });
      // Random delay, so a server restart doesn't bring everyone back in the same instant.
      timer = setTimeout(start, Math.min(15_000, 500 * 2 ** tries) * (0.5 + Math.random() / 2));
      tries += 1;
    };

    const loadChat = () => api(`/matches/${id}/chat`).then((r) => !stopped && dispatch({ type: 'chatHistory', messages: r.messages })).catch(() => !stopped && dispatch({ type: 'chatFailed' }));

    const refresh = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => api(`/matches/${id}`).then((r) => !stopped && dispatch({ type: 'load', match: r.match })).catch(() => {}), 200 + Math.random() * 1200);
    };

    const watchSilence = () => {
      clearTimeout(silence);
      // Quiet can be a break between overs, so ask before deciding the link is dead.
      silence = setTimeout(() => {
        if (ws?.readyState === 1) ws.send('{"type":"ping"}');
        silence = setTimeout(() => ws?.close(), 5000);
      }, 10_000);
    };

    function connect() {
      const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${encodeURIComponent(id)}&since=${last.current}`);
      ws = socket;
      watchSilence();
      socket.onmessage = (event) => {
        if (stopped || socket !== ws) return;
        const m = JSON.parse(event.data);
        watchSilence();
        if (m.type === 'welcome') {
          if (startOver(m, last.current)) { loaded = false; socket.close(); return; }
          tries = 0;
          dispatch({ patch: { status: 'live', liveFrom: m.lastSeq } });
        } else if (m.type === 'ball') {
          if (m.seq <= last.current) return;
          if (last.current && m.seq !== last.current + 1) { socket.close(); return; }
          last.current = m.seq;
          dispatch({ type: 'ball', ball: m });
          // Some things only the whole match has, such as finished stands and who is still to bat.
          const opening = m.innings === 1 && m.label === '0.1';
          if (m.overComplete || m.inningsComplete || m.wicket || opening) refresh();
        } else if (m.type === 'commentary') dispatch({ type: 'commentary', m });
        else if (m.type === 'chat') dispatch({ type: 'chat', message: m.message });
        else if (m.type === 'presence') dispatch({ patch: { viewers: m.viewers } });
        else if (m.type === 'leaderboard') dispatch({ patch: { settled: m.settled } });
        else if (m.type === 'innings_summary') dispatch({ type: 'summary', summary: m.summary });
      };
      socket.onclose = () => { if (socket === ws) { clearTimeout(silence); retry(); } };
    }

    async function start() {
      clearTimeout(timer);
      if (loaded) { connect(); loadChat(); return; }
      try {
        const [{ match }, { balls }, { summaries }] = await Promise.all([api(`/matches/${id}`), api(`/matches/${id}/feed`), api(`/matches/${id}/summaries`)]);
        if (stopped) return;
        loaded = true;
        last.current = balls.at(-1)?.seq ?? 0;
        dispatch({ type: 'load', match, balls });
        dispatch({ patch: { summaries } });
        loadChat();
        connect();
      } catch (error) {
        if (stopped) return;
        dispatch({ type: 'error', error });
        if (error.status !== 404) retry();
      }
    }

    const online = () => { tries = 0; if (!ws || ws.readyState > 1) start(); };
    const offline = () => { dispatch({ type: 'status', status: 'offline' }); ws?.close(); };
    const visible = () => { if (document.visibilityState === 'visible') online(); };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    reload.current = () => { tries = 0; start(); };
    reloadChat.current = loadChat;
    start();
    return () => {
      stopped = true;
      [timer, refreshTimer, silence].forEach(clearTimeout);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
      ws?.close();
    };
  }, [id]);

  // Keep the last known scorecard for offline use.
  const { match, balls, savedAt } = state;
  useEffect(() => {
    if (!match || savedAt) return;
    try {
      localStorage.setItem(cacheKey(id), JSON.stringify({ match, balls: balls.slice(-30), savedAt: Date.now() }));
    } catch { /* storage full or blocked: offline view is optional */ }
  }, [id, match, balls, savedAt]);

  const addChat = useCallback((message) => dispatch({ type: 'chat', message }), []);
  const retryChat = useCallback(() => reloadChat.current(), []);
  return { ...state, addChat, retryChat, retry: () => reload.current() };
}
