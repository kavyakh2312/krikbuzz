import { useEffect, useId, useRef, useState } from 'react';
import { Button, Problem } from '../components/ui.jsx';
import { api } from '../services/api.js';
import { coinPath, FLIGHT, LASTS } from './coin.js';
import { Pick } from './parts.jsx';

const setting = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
/** Motion and sound follow the same two switches as the match animations. */
const calm = () => (setting('krikbuzz.motion') ? setting('krikbuzz.motion') === 'off' : matchMedia('(prefers-reduced-motion: reduce)').matches);
const NAME = { heads: 'Heads', tails: 'Tails' };

let audio;
/** Called from the press itself, as browsers require. Does nothing unless sound is on. */
function readySound() {
  if (setting('krikbuzz.sound') !== 'on') return () => {};
  try { audio ??= new AudioContext(); audio.resume().catch(() => {}); } catch { return () => {}; }
  return (loud) => {
    try {
      for (const [freq, length, gain] of [[2350, 0.22, 0.05], [3720, 0.14, 0.03]]) {
        const [osc, amp, t] = [audio.createOscillator(), audio.createGain(), audio.currentTime];
        osc.frequency.value = freq;
        amp.gain.setValueAtTime(gain * loud, t);
        amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
        osc.connect(amp).connect(audio.destination);
        osc.start(t);
        osc.stop(t + length);
      }
    } catch { /* sound is never worth an error */ }
  };
}

function Face({ side }) {
  const id = useId();
  return (
    <svg viewBox="0 0 200 200" className={`coin-face ${side}`} aria-hidden="true">
      <circle className="metal" cx="100" cy="100" r="99" />
      <circle className="beads" cx="100" cy="100" r="90" />
      <circle className="ring" cx="100" cy="100" r="81" />
      <defs>
        <g id={id}>
          {side === 'heads' ? (
            <>
              {[-1, 1].map((d) => (
                <g key={d} transform={`translate(100 78) rotate(${d * 48})`}>
                  <path d="M-10-6l6-9h8l6 9V46q-10 7-20 0z" />
                  <path d="M-3.5-17V-50a3.5 3.5 0 0 1 7 0v33z" />
                </g>
              ))}
              <circle cx="100" cy="118" r="9.5" />
            </>
          ) : (
            <>
              {[78, 97, 116].map((x) => <rect key={x} x={x} y="52" width="7" height="70" rx="2" />)}
              <rect x="77" y="44" width="22" height="5.5" rx="2.5" />
              <rect x="102" y="44" width="22" height="5.5" rx="2.5" />
              <circle cx="146" cy="112" r="10" />
              <path d="M52 124h100v4H52z" />
            </>
          )}
          <text className="coin-word" x="100" y="161">{NAME[side]}</text>
        </g>
      </defs>
      <use href={`#${id}`} className="lit" x="1.4" y="1.6" />
      <use href={`#${id}`} className="cut" />
    </svg>
  );
}

/** The coin over a strip of turf. `side` is the face it rests on. */
function Coin({ side, coin, shadow }) {
  return (
    <div className="coin-ground" aria-hidden="true">
      <span className="coin-shadow" ref={shadow} />
      <span className="coin" data-side={side} ref={coin}>
        {[-3, -2, -1, 0, 1, 2, 3].map((z) => <i key={z} style={{ transform: `translateZ(${z * 0.055}rem)` }} />)}
        <Face side="heads" />
        <Face side="tails" />
      </span>
    </div>
  );
}

/**
 * The toss, as one step of setting up. The server tosses the coin and keeps the side;
 * this page plays it, then asks who won and what they chose. `toss` is what is stored,
 * `picked` what has been chosen here.
 */
export function TossStep({ match, f, change, onMatch }) {
  const { toss } = match;
  const { toss: picked } = f;
  const [busy, setBusy] = useState(null); // 'toss' | 'skip'
  const [error, setError] = useState(null);
  const [flying, setFlying] = useState(null); // the match as it will be once the coin lands
  const pressed = useRef(false);
  const landed = useRef(null);
  const [coin, shadow, title] = [useRef(null), useRef(null), useRef(null)];

  async function ask(what) {
    if (pressed.current) return; // a double press is one press
    pressed.current = true;
    const ping = what === 'toss' ? readySound() : null;
    setBusy(what);
    setError(null);
    try {
      const { match: next } = await api(`/community/matches/${match.id}/toss${what === 'skip' ? '/skip' : ''}`, { method: 'POST', body: {} });
      if (what === 'skip') change({ toss: {} });
      if (what === 'skip' || calm()) { onMatch(next); landed.current = what; } else setFlying({ next, ping });
    } catch (e) {
      setError(e.message);
      // Tossed or started somewhere else meanwhile: show how it stands.
      if (e.status === 409) await api(`/community/matches/${match.id}`).then((r) => onMatch(r.match)).catch(() => {});
    } finally { pressed.current = false; setBusy(null); }
  }

  useEffect(() => {
    if (!flying) return undefined;
    const { next, ping } = flying;
    const path = coinPath(next.toss.side);
    const run = [coin.current.animate(path.coin, { duration: LASTS, fill: 'forwards' }), shadow.current.animate(path.shadow, { duration: LASTS, fill: 'forwards' })];
    let done = false;
    const land = () => {
      if (done) return;
      done = true;
      landed.current = 'toss';
      setFlying(null);
      onMatch(next);
    };
    const timers = [setTimeout(() => ping(1), LASTS * FLIGHT[1]), setTimeout(() => ping(0.4), LASTS * 0.85), setTimeout(land, LASTS)];
    return () => { timers.forEach(clearTimeout); run.forEach((a) => a.cancel()); if (!done) onMatch(next); }; // leaving early still keeps the result
  }, [flying]);

  // The button that was pressed is gone, so the keyboard goes to what came of it.
  useEffect(() => { if (landed.current) { landed.current = null; title.current?.focus({ preventScroll: true }); } }, [toss?.status, toss?.side]);

  async function choose(patch) {
    const now = { ...picked, ...patch };
    change({ toss: now });
    setError(null);
    if (!now.winner || !now.chose) return;
    try { onMatch((await api(`/community/matches/${match.id}`, { method: 'PATCH', body: { toss: now } })).match); } catch (e) { setError(`${e.message} Your choice is still here. Press Next to save it.`); }
  }

  const names = match.teams.map((t) => t.name);
  const at = 'ab'.indexOf(picked.winner);
  const first = at >= 0 && picked.chose && names[picked.chose === 'bat' ? at : 1 - at];
  const skipped = toss?.status === 'skipped';
  const settled = toss && !skipped;
  return (
    <div className="toss">
      {(!settled || toss.side) && (
        <div className="toss-stage" data-skipped={skipped || undefined}>
          <Coin side={toss?.side ?? 'heads'} coin={coin} shadow={shadow} />
          <div className="toss-said">
            <h3 ref={title} tabIndex={-1}>{flying ? 'The coin is in the air' : skipped ? 'Toss skipped' : toss ? NAME[toss.side] : 'Toss a coin?'}</h3>
            <p className="muted">{flying ? 'Heads or tails?' : skipped ? 'Nobody won it. You choose who bats when the match starts.' : toss ? 'The result is saved and can’t change.' : 'Call heads or tails first, then toss it here.'}</p>
          </div>
          {!settled && (
            <div className="toss-acts">
              <Button variant={skipped ? 'secondary' : 'primary'} size="lg" busy={busy === 'toss' || Boolean(flying)} disabled={Boolean(busy || flying)} onClick={() => ask('toss')}>{skipped ? 'Do the toss after all' : 'Do the toss'}</Button>
              {!skipped && <Button size="lg" busy={busy === 'skip'} disabled={Boolean(busy || flying)} onClick={() => ask('skip')}>Skip toss</Button>}
            </div>
          )}
        </div>
      )}
      <p className="sr" role="status">{toss?.side ? `The coin landed on ${toss.side}.` : skipped ? 'Toss skipped.' : ''}</p>
      {settled && (
        <>
          <Pick label="Who won the toss?" columns={2} value={picked.winner} onChange={(winner) => choose({ winner })} options={names.map((text, i) => ({ id: 'ab'[i], text }))} />
          {picked.winner && <Pick label={`${names[at]} chose to`} columns={2} value={picked.chose} onChange={(chose) => choose({ chose })} options={[{ id: 'bat', text: 'Bat first' }, { id: 'bowl', text: 'Bowl first' }]} />}
          {first && <p className="callout"><b>{first} bat first.</b></p>}
        </>
      )}
      {error && <Problem>{error}</Problem>}
    </div>
  );
}
