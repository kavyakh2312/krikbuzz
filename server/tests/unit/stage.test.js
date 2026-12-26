import { describe, expect, it } from 'vitest';
import { StageController, usualGap } from '../../../client/src/stage/controller.js';
import { SAMPLES } from '../../../client/src/stage/samples.js';
import { buildScene, callFor, idleFrame, sceneType } from '../../../client/src/stage/scene.js';
import { project, ROPE } from '../../../client/src/stage/world.js';
import { applyDelivery, createMatchState } from '../../src/modules/cricket/engine.js';
import { generateDelivery } from '../../src/modules/cricket/generator.js';
import { FEATURE_TEAMS } from '../../src/modules/cricket/teams.js';

const samples = Object.entries(SAMPLES);
const cuts = samples.flatMap(([name, ball]) => [[name, 'full', ball, {}], [name, 'quick', ball, { quick: true }]]);
const walk = (scene, step, fn) => { for (let t = 0; t <= scene.duration; t += step) fn(scene.frame(t), t); };
const beyondRope = ([x, y]) => Math.hypot(x / ROPE.rx, (y - ROPE.cy) / ROPE.ry) >= 0.995;

/** Two whole matches from the real generator. */
function bowled() {
  const balls = [];
  for (const loop of [1, 2]) {
    let state = createMatchState(FEATURE_TEAMS, { oversPerInnings: 20, loop });
    while (!state.complete && balls.length < 600) {
      const r = applyDelivery(state, generateDelivery(state));
      state = r.state;
      balls.push({ ...r.ball, seq: balls.length + 1 });
    }
  }
  return balls;
}

describe('scenes', () => {
  it.each(cuts)('%s (%s): the ball moves smoothly, stays above ground and the result is shown in time', (name, cut, ball, options) => {
    const scene = buildScene(ball, options);
    expect(scene.reveal).toBeGreaterThan(0);
    expect(scene.reveal).toBeLessThan(scene.duration);
    expect(scene.duration).toBeLessThan(cut === 'quick' ? 4.2 : 9.1);
    let last = null;
    const steps = [];
    walk(scene, 1 / 120, ({ ball: b, cam, people }) => {
      expect([cam.zoom, cam.x, cam.y, ...people.flatMap((p) => p.at)].every(Number.isFinite)).toBe(true);
      if (b) {
        expect(b.at.every(Number.isFinite)).toBe(true);
        expect(b.at[2]).toBeGreaterThan(-0.01);
        if (last) steps.push(Math.hypot(...b.at.map((v, i) => v - last[i])));
      }
      last = b?.at ?? null;
    });
    expect(Math.max(...steps)).toBeLessThan(0.56); // 67 m/s: hard, but the eye can follow it
    // A jump is one step far longer than the ones on both sides of it.
    const jumps = steps.filter((s, i) => i > 0 && s > 0.15 && s > 1.7 * Math.max(steps[i - 1], steps[i + 1] ?? 0));
    expect(jumps).toEqual([]);
  });

  it('shows a four crossing the rope on the ground and a six clearing it in the air', () => {
    const height = (ball) => { let z = null; walk(buildScene(ball), 1 / 120, ({ ball: b }) => { if (z === null && b && beyondRope(b.at)) z = b.at[2]; }); return z; };
    expect(height(SAMPLES.four)).toBeLessThan(0.3);
    expect(height(SAMPLES.six)).toBeGreaterThan(4);
    expect(height(SAMPLES.sixStraight)).toBeGreaterThan(4);
  });

  it('keeps the whole flight of a six in the picture', () => {
    walk(buildScene(SAMPLES.six), 1 / 30, ({ ball: b, cam }) => {
      if (!b) return;
      const p = project(b.at);
      expect(Math.abs(p.x - cam.x) * cam.zoom).toBeLessThan(200);
      expect(Math.abs(p.y - cam.y) * cam.zoom).toBeLessThan(125);
    });
  });

  it('breaks the wicket only for dismissals that break it', () => {
    for (const [, ball] of samples) {
      let broken = false;
      walk(buildScene(ball), 0.05, (f) => { broken ||= Boolean(f.broken); });
      expect([ball.wicket?.type, broken]).toEqual([ball.wicket?.type, ['bowled', 'stumped', 'run out', 'hit wicket'].includes(ball.wicket?.type)]);
    }
  });

  it('never plays the bat sound for leg byes, byes, wides or a ball that beat the bat', () => {
    for (const name of ['legByes', 'byes', 'byesFour', 'wide', 'wideFour', 'missed', 'left', 'pad', 'bowled', 'lbw', 'stumped']) {
      expect([name, buildScene(SAMPLES[name]).cues.map((c) => c.sound)]).toEqual([name, expect.not.arrayContaining(['bat'])]);
    }
    for (const name of ['four', 'six', 'one', 'caught', 'blocked']) expect(buildScene(SAMPLES[name]).cues.map((c) => c.sound)).toContain('bat');
  });

  it('tells the scored result for every ball of two full matches, and never changes it', () => {
    const balls = bowled();
    expect(balls.length).toBeGreaterThan(200);
    for (const ball of balls) {
      const before = JSON.stringify(ball);
      const { call, type } = buildScene(ball, { quick: ball.seq % 2 === 0 });
      expect(JSON.stringify(ball)).toBe(before);
      if (ball.wicket) expect([type, call.big]).toEqual([ball.wicket.type, 'OUT']);
      else if (ball.kind === 'wide') expect(call.big).toBe('WD');
      else if (ball.boundary) expect([type, call.big]).toEqual(ball.boundary === 6 ? ['six', 'SIX'] : ['four', 'FOUR']);
      else if (ball.kind === 'noball') expect(call.big).toBe('NB');
      else expect(call.big).toBe(String(ball.runs));
    }
  });

  it('still plays older balls that do not say how they were played', () => {
    for (const [name, ball] of samples) {
      const { play, ...old } = ball;
      const scene = buildScene(old);
      expect([name, scene.call.big]).toEqual([name, callFor(ball).big]);
      if (ball.wicket || ball.runs) expect(sceneType(old)).toBe(sceneType(ball));
    }
  });

  it('has a calm scene between balls', () => {
    const { ball, broken, people } = idleFrame(12.3);
    expect([ball, broken, people.length]).toEqual([null, null, 14]);
  });
});

describe('stage controller', () => {
  function stage(options = {}) {
    let time = 0;
    let timers = [];
    const sounds = [];
    const c = new StageController({
      now: () => time,
      setTimer: (fn, ms) => { const timer = { fn, at: time + ms }; timers.push(timer); return timer; },
      clearTimer: (timer) => { timers = timers.filter((x) => x !== timer); },
      sound: (name) => sounds.push(name),
      ...options,
    });
    c.settle(10);
    c.setWatching(true);
    return {
      c, sounds,
      run(ms, drawing = true) {
        for (const end = time + ms; time < end;) {
          time += 16;
          if (drawing) c.tick();
          for (const timer of timers.filter((x) => x.at <= time)) { timers = timers.filter((x) => x !== timer); timer.fn(); }
        }
      },
    };
  }
  const ball = (seq, name = 'one') => ({ ...SAMPLES[name], seq });

  it('holds the score until the result is clear: call first, then the score', () => {
    const { c, run } = stage();
    const order = [];
    c.subscribe(() => { const { playing, call, shown } = c.snapshot(); order.push(`${playing ? 'playing' : 'idle'} ${call?.big ?? '-'} ${shown}`); });
    c.arrive(ball(11, 'bowled'), 10_000);
    run(9000);
    expect([...new Set(order)]).toEqual(['playing - 10', 'playing OUT 10', 'playing OUT 11', 'idle OUT 11', 'idle - 11']);
  });

  it('plays balls one at a time, in order, and never the same ball twice', () => {
    const { c, run } = stage();
    c.arrive(ball(11), 10_000);
    run(1000);
    c.arrive(ball(12, 'four'), 10_000);
    c.arrive(ball(12, 'four'), 10_000);
    c.arrive(ball(11), 10_000);
    expect([c.playing.seq, c.snapshot().shown]).toEqual([11, 10]);
    run(6000);
    expect(c.playing.seq).toBe(12);
    run(9000);
    c.arrive(ball(12, 'four'), 10_000);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 12, cuts: 2 });
  });

  it('jumps to the newest ball when it falls behind, showing the score up to it', () => {
    const { c, run } = stage();
    c.arrive(ball(11), 10_000);
    run(500);
    c.arrive(ball(12), 10_000);
    c.arrive(ball(13, 'six'), 10_000);
    expect([c.playing.seq, c.snapshot().shown]).toEqual([13, 12]);
    run(9000);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 13 });
  });

  it('fits every scene between balls at both match speeds', () => {
    for (const gap of [10_000, 2250]) for (const [, b] of samples) {
      const { c, run } = stage();
      c.arrive({ ...b, seq: 11 }, gap);
      run(gap);
      expect(c.snapshot()).toMatchObject({ playing: false, shown: 11 });
    }
  });

  it('shows the score at once on skip, when hidden, and when nobody is looking', () => {
    const { c, run } = stage();
    c.arrive(ball(11), 10_000);
    run(300);
    c.skip();
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 11 });
    c.arrive(ball(12), 10_000);
    run(300);
    c.arrive(ball(13), 10_000);
    c.setWatching(false);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 13 });
    c.arrive(ball(14), 10_000);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 14 });
  });

  it('shows one still picture and the call with reduced motion', () => {
    const { c, run, sounds } = stage();
    c.setStill(true);
    c.arrive(ball(11, 'bowled'), 10_000);
    expect(c.snapshot()).toMatchObject({ playing: false, still: true, shown: 11, call: { big: 'OUT' } });
    const [a, b] = [c.tick(), (run(500), c.tick())];
    expect(a).toBe(b);
    expect(sounds).toEqual([]);
  });

  it('releases the score even if the browser stops drawing', () => {
    const { c, run } = stage();
    c.arrive(ball(11, 'bowled'), 10_000);
    run(8000, false);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 11 });
  });

  it('shows the score if a scene cannot be built', () => {
    const { c } = stage({ build: () => { throw new Error('no'); } });
    c.arrive(ball(11), 10_000);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 11, call: null });
  });

  it('replays without touching the score, and gives way to a new ball', () => {
    const { c, run, sounds } = stage();
    c.replay(ball(10, 'four'));
    expect(c.snapshot()).toMatchObject({ playing: true, replay: true, shown: 10 });
    run(3000);
    expect(sounds).toContain('bat');
    c.arrive(ball(11), 10_000);
    expect(c.snapshot()).toMatchObject({ playing: true, replay: false, shown: 10 });
    expect(c.playing.seq).toBe(11);
  });

  it('settles to the latest ball after a reconnect without playing the missed ones', () => {
    const { c, run } = stage();
    c.arrive(ball(11), 10_000);
    run(200);
    c.settle(25);
    expect(c.snapshot()).toMatchObject({ playing: false, shown: 25, call: null });
  });

  it('reads the pace of the match from the balls', () => {
    const at = (...ts) => ts.map((t) => ({ ts: t }));
    expect(usualGap(at(0, 2250, 4500, 6750))).toBe(2250);
    expect(usualGap(at(0, 10_000, 28_000, 38_000, 48_000))).toBe(10_000);
    expect(usualGap(at(5))).toBe(10_000);
  });
});
