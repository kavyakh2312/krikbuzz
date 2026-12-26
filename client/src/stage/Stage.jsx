import { useEffect, useRef } from 'react';
import { IconButton } from '../components/ui.jsx';
import { theme } from '../theme.js';
import { plural, result, surname } from '../utils/match.js';
import { kit, UMPIRE } from './figure.js';
import { LIGHTS, paintFrame, paintGround } from './paint.js';
import { idleFrame } from './scene.js';

const DISSOLVE = 260;

/** Runs the drawing loop outside React: one canvas, one animation frame at a time. */
function useStage(canvasRef, controller, { bat, field }) {
  const colours = useRef({ bat, field });
  const redress = useRef(() => {});
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const before = document.createElement('canvas');
    let lit;
    let worn;
    let kits;
    let ground;
    let frame;
    let timer;
    let seen = false;
    let cuts = controller.view.cuts;
    let cutAt = -Infinity;
    let wasPlaying = false;
    let broken = false;
    let load = 0; // average time to draw a frame, in ms
    let sharp = Math.min(devicePixelRatio, 2);

    const size = () => {
      const width = Math.round(canvas.clientWidth * sharp);
      if (width && canvas.width !== width) { canvas.width = width; canvas.height = Math.round(width * 0.625); }
    };
    // Dissolve between shots, as television does, so nothing ever jumps.
    const dissolve = (from) => {
      before.width = canvas.width;
      before.height = canvas.height;
      before.getContext('2d').drawImage(canvas, 0, 0);
      cutAt = from;
    };
    function draw(now) {
      frame = 0;
      if (!seen || broken) return;
      const began = performance.now();
      try {
        size();
        const shot = controller.tick();
        const { view } = controller;
        if (view.cuts !== cuts || wasPlaying !== view.playing) {
          cuts = view.cuts;
          wasPlaying = view.playing;
          dissolve(view.still ? -Infinity : now);
        }
        const still = controller.still;
        const next = shot ?? (controller.idle ?? idleFrame)(still ? 0 : now / 1000);
        next.people.forEach((p) => { p.colours = kits[p.team]; });
        paintFrame(ctx, ground, next, { width: canvas.width, colours: worn, time: now / 1000, lit });
        const k = (now - cutAt) / DISSOLVE;
        if (k < 1) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = 1 - k;
          ctx.drawImage(before, 0, 0);
          ctx.globalAlpha = 1;
        }
        // A device that can't keep up gets a smaller picture, then a steady half rate.
        if (view.playing) load += (performance.now() - began - load) * 0.05;
        if (load > 11 && sharp > 1) { sharp = Math.max(1, sharp - 0.5); load = 0; }
        // Between balls almost nothing moves, so draw less and save the battery.
        if (still && !controller.scene) timer = setTimeout(queue, 400);
        else if (!shot && k >= 1) timer = setTimeout(queue, 45);
        else if (load > 11) timer = setTimeout(queue, 18);
        else queue();
      } catch {
        broken = true; // the page carries on without the pictures
        controller.setWatching(false);
      }
    }
    const queue = () => { clearTimeout(timer); frame ||= requestAnimationFrame(draw); };
    const watch = () => {
      const on = seen && !document.hidden && !broken;
      controller.setWatching(on);
      if (on) queue();
    };
    // Someone reading the chat further down gets the score at once, with nothing held back.
    const visible = new IntersectionObserver(([e]) => { seen = e.isIntersecting; watch(); }, { threshold: 0.25 });
    let gone = false;
    const scenery = () => {
      lit = LIGHTS[theme.view.shown];
      worn = colours.current;
      kits = { bat: kit(worn.bat), field: kit(worn.field), umpire: UMPIRE };
      ground = paintGround(worn.bat, lit);
    };
    const begin = () => { if (gone) return; scenery(); visible.observe(canvas); };
    // The boards use the score typeface, so wait for it, but not for long.
    Promise.race([document.fonts?.load("700 12px 'Sofia Sans Extra Condensed Variable'"), new Promise((r) => { setTimeout(r, 800); })]).then(begin, begin);
    // The light and the side batting can change while a ball plays. It plays on, in the new colours.
    const repaint = () => {
      if (gone || !ground || (lit === LIGHTS[theme.view.shown] && worn === colours.current)) return;
      scenery();
      if (canvas.width) dissolve(controller.still ? -Infinity : performance.now());
      if (seen) queue();
    };
    redress.current = repaint;
    const relight = theme.subscribe(() => setTimeout(repaint)); // after the page itself has changed
    document.addEventListener('visibilitychange', watch);
    return () => {
      gone = true;
      relight();
      visible.disconnect();
      document.removeEventListener('visibilitychange', watch);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      controller.setWatching(false);
      before.width = 0;
      if (ground) ground.width = 0;
    };
  }, [canvasRef, controller]);
  useEffect(() => {
    if (colours.current.bat === bat && colours.current.field === field) return;
    colours.current = { bat, field };
    redress.current();
  }, [bat, field]);
}

/** The live scene, with the call on it, and under it the ball being shown and the controls. */
export function Stage({ match, balls, p }) {
  const canvas = useRef(null);
  const { view, controller } = p;
  const last = balls.at(-1);
  const now = view.playing && !view.replay ? controller.playing : last;
  // Dressed for the ball being shown: the score above may still be at the ball before, in the other innings.
  const batting = (now ?? match).score.teamId;
  const colour = (bats) => match.teams.find((t) => (t.id === batting) === bats).color;
  useStage(canvas, controller, { bat: colour(true), field: colour(false) });

  const known = now && now.seq === last?.seq; // is this ball's result out yet?
  const overEnded = !view.playing && !view.call && last?.overComplete;
  return (
    <div className="scene">
      <div className="stage">
        <canvas ref={canvas} role="img" aria-label="Animated view of the match. Each result is also written in the ball by ball commentary." />
        <div className="notes" aria-hidden="true">{view.notes.map((n) => <span key={n.text}>{n.text}</span>)}{view.replay && <span>Replay</span>}</div>
        {view.call && (
          <p className={`call ${view.call.kind}`} key={view.cuts} aria-hidden="true"><b>{view.call.big}</b><span>{view.call.small}</span></p>
        )}
        {overEnded && (
          <p className="over-card" key={last.seq} aria-hidden="true"><b>End of over {last.over}</b><span>{plural(last.overRuns, 'run')}{last.overWickets > 0 && `, ${plural(last.overWickets, 'wicket')}`}</span></p>
        )}
      </div>
      <div className="stage-bar">
        {now && <p aria-hidden="true"><b className="num">{now.label}</b><span className="who">{now.bowler.name ? <>{surname(now.bowler.name)} to {surname(now.batter.name)}</> : now.batter.name}</span>{known && <span className={`result ${result(now).kind}`}>{result(now).text}</span>}</p>}
        <div className="stage-tools" role="group" aria-label="Animation">
          {view.playing
            ? <IconButton icon="skip" label="Skip this animation" tip="Skip" onClick={() => controller.skip()} />
            : <IconButton icon="replay" label="Replay the last ball" tip="Replay" onClick={() => controller.replay(last)} disabled={!last} />}
          <IconButton icon={p.sound ? 'sound' : 'mute'} label="Sound" tip={p.sound ? 'Sound on' : 'Sound off'} aria-pressed={p.sound} onClick={p.toggleSound} />
          <IconButton icon={p.calm ? 'still' : 'motion'} label="Motion" tip={p.calm ? 'Motion off' : 'Motion on'} aria-pressed={!p.calm} onClick={p.toggleCalm} />
        </div>
      </div>
    </div>
  );
}
