import { useEffect, useMemo, useRef, useState } from 'react';
import { ballsLeft, build, canHaveShot } from '../../../shared/community/engine.js';
import { SETTINGS } from '../../../shared/community/settings.js';
import { ballsOf, plural, rate, teamOf } from './model.js';
import { setupOf } from './outbox.js';

/** The match as the page and the animation read it, after a given event. */
export function viewAt(match, events, lines) {
  const state = build(setupOf(match), events);
  const balls = ballsOf(state, match, lines);
  const inn = state.innings.at(-1);
  return { seq: balls.at(-1)?.seq ?? 0, state, balls, teams: match.teams, score: { teamId: inn?.batting ?? match.teams[0].id } };
}

/** The newest ball while its direction may still come. `null` once it is here, or once anything else has happened. */
export const awaited = (match, events) => (match.wheel && events.at(-1)?.type === 'ball' ? events.at(-1) : null);

// Where the picture stands before a match's first ball, so that ball is news too.
export const BEFORE = 0.5;

/**
 * The match just before each of the last few balls, so the score can follow the picture.
 * The stage asks by number: the ball it last showed, or the number just before the one it
 * is playing, which here may be a direction or a change of bowler.
 */
export function trailOf(match, events, balls, lines) {
  return balls.slice(-3).flatMap((b) => {
    const at = balls.indexOf(b);
    const was = viewAt(match, events.filter((e) => e.seq < b.seq), lines);
    return [{ ...was, seq: at ? balls[at - 1].seq : BEFORE }, { ...was, seq: b.seq - 1 }];
  });
}

/**
 * A friendly match in the shape the animation expects. The newest ball waits a few
 * seconds for its direction, so the picture can show where it went; then it plays
 * without one. Corrections move the score but never replay a ball.
 */
export function useWatch(v) {
  const { match, events, lines, from } = v;
  const [released, setReleased] = useState(0);
  const last = match && awaited(match, events);
  const seq = last && last.seq > from && last.seq > released ? last.seq : null;
  const waits = useMemo(() => {
    if (!seq || document.visibilityState !== 'visible') return false;
    const b = build(setupOf(match), events).feed.findLast((x) => x.seq === seq);
    return Boolean(b && canHaveShot(b));
  }, [seq]);
  useEffect(() => {
    if (!seq) return undefined;
    const t = setTimeout(() => setReleased(seq), SETTINGS.directionWaitMs);
    return () => clearTimeout(t);
  }, [seq]);

  const shown = useMemo(() => (seq && waits ? events.filter((e) => e.seq < seq) : events), [events, seq, waits]);
  const now = useMemo(() => (match ? viewAt(match, shown, lines) : null), [match, shown, lines]);
  const trail = useMemo(() => (now ? trailOf(match, shown, now.balls, lines) : []), [now, shown]);
  // Taking a ball back and putting it back isn't news, so its number counts as already seen.
  const corrected = useMemo(() => Math.max(0, ...shown.flatMap((e) => (e.type === 'revise' ? e.changes.map((c) => c.target) : []))), [shown]);
  const count = useMemo(() => events.filter((e) => e.type === 'revise').length, [events]);
  return { match: now, balls: now?.balls ?? [], trail, liveFrom: Math.max(from, corrected), corrections: count };
}

/** The page's title, and what is announced when something big happens. */
export function headline(match, state) {
  const inn = state.innings.at(-1);
  return inn ? `${teamOf(match, inn.batting).name} ${inn.runs}/${inn.wickets} (${inn.score.overs})` : match.name;
}

export function useAnnounce(ball, corrections, seenFrom) {
  const [text, setText] = useState('');
  const was = useRef(corrections);
  useEffect(() => {
    if (corrections !== was.current) { was.current = corrections; if (seenFrom < Infinity) setText('Score corrected.'); return; }
    if (!ball || ball.seq <= seenFrom) return;
    const score = `${ball.score.team} ${ball.score.runs} for ${ball.score.wickets}.`;
    if (ball.wicket || ball.boundary) setText(`${ball.commentary.text} ${score}`);
    else if (ball.overComplete) setText(`End of over ${ball.over}. ${score}`);
  }, [ball, corrections, seenFrom]);
  return text;
}

export { ballsLeft, plural, rate };
