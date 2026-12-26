import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { playSound, wakeSound } from './sound.js';
import { StageController, usualGap } from './controller.js';

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode: lasts for this visit */ } };

/**
 * The match as the stage is telling it. Until a ball's result is clear on the
 * stage, `match` and `balls` stop at the ball before. The live data in `m` is
 * never touched, and everything that acts on the match (predictions) uses that.
 * `options` lets another kind of match bring its own scenes and words.
 */
export function usePresentation(m, options) {
  const [sound, setSound] = useState(() => read('krikbuzz.sound') === 'on');
  const [calm, setCalm] = useState(() => (read('krikbuzz.motion') ? read('krikbuzz.motion') === 'off' : matchMedia('(prefers-reduced-motion: reduce)').matches));
  const [controller] = useState(() => new StageController(options));
  const view = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const last = m.balls.at(-1);
  const seq = last?.seq ?? 0;

  useEffect(() => { controller.sound = sound ? playSound : () => {}; }, [controller, sound]);
  useLayoutEffect(() => { controller.setStill(calm); }, [controller, calm]);
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)');
    const follow = () => { if (!read('krikbuzz.motion')) setCalm(q.matches); };
    q.addEventListener('change', follow);
    return () => q.removeEventListener('change', follow);
  }, []);
  useLayoutEffect(() => {
    if (!seq) return;
    // Only balls bowled while we were connected are news. The rest is history.
    if (seq > m.liveFrom && seq > controller.view.shown && controller.view.shown > 0) controller.arrive(last, usualGap(m.balls));
    else if (seq !== controller.view.shown) controller.settle(seq);
  }, [controller, seq, m.liveFrom]);

  const { shown } = view;
  const behind = shown > 0 && shown < seq;
  const match = (behind && m.trail.find((s) => s.seq === shown)) || m.match;
  const balls = useMemo(() => (behind && match !== m.match ? m.balls.filter((b) => b.seq <= shown) : m.balls), [m.balls, m.match, match, behind, shown]);
  return {
    match, balls, view, controller, sound, calm,
    toggleSound: () => { if (!sound) wakeSound(); write('krikbuzz.sound', sound ? 'off' : 'on'); setSound(!sound); },
    toggleCalm: () => { write('krikbuzz.motion', calm ? 'on' : 'off'); setCalm(!calm); },
  };
}
