import { buildScene, callFor as wordsOf } from './scene.js';

/**
 * Decides what the stage shows and which ball the page may reveal.
 *
 * It only presents: `shown` is the last ball whose result is on screen. It
 * holds at most one waiting ball, so a burst, a slow phone or a hidden tab can
 * never build a backlog; the older balls go straight to the page.
 */
export class StageController {
  constructor({ now = () => performance.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id), build = buildScene, callFor = wordsOf, sound = () => {} } = {}) {
    Object.assign(this, { now, setTimer, clearTimer, build, callFor, sound });
    this.view = { shown: 0, playing: false, call: null, notes: [], still: false, replay: false, cuts: 0 };
    this.listeners = new Set();
    this.scene = null;
    this.waiting = null;
    this.watching = false; // is a stage on screen and able to draw?
    this.still = false; // reduced motion
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };

  snapshot = () => this.view;

  #set(patch) {
    this.view = { ...this.view, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  /** Show everything up to `seq` now: page load, reconnect, or nobody looking. */
  settle(seq) {
    if (this.view.replay) { this.#set({ shown: seq }); return; }
    this.waiting = null;
    this.#stop({ shown: seq });
  }

  /** A ball has just been bowled. `gap` is the usual time between balls, in ms. */
  arrive(ball, gap) {
    if (ball.seq <= this.view.shown || ball.seq === this.playing?.seq || ball.seq === this.waiting?.ball.seq) return;
    if (this.still) {
      this.waiting = null;
      this.#still(ball);
    } else if (!this.watching) this.settle(ball.seq);
    else if (!this.scene || this.view.replay || this.waiting) {
      this.waiting = null;
      this.#play(ball, gap);
    } else this.waiting = { ball, gap };
  }

  replay(ball) {
    if (!ball || this.view.playing) return;
    if (this.still) this.#still(ball);
    else this.#play(ball, Infinity, true);
  }

  skip() {
    const next = this.waiting;
    this.waiting = null;
    this.#stop(this.playing && !this.view.replay ? { shown: next?.ball.seq ?? this.playing.seq } : {});
  }

  setWatching(on) {
    if (on === this.watching) return;
    this.watching = on;
    if (!on && this.scene) this.skip();
  }

  setStill(on) {
    this.still = on;
    if (this.scene) this.skip();
  }

  #play(ball, gap, replay = false) {
    // The slowest pace that still ends before the next ball is due.
    const quick = gap < 5500;
    const budget = (gap - (quick ? 120 : 900)) / 1000;
    try {
      this.scene = this.build(ball, { quick });
      this.scene.frame(0);
    } catch {
      this.scene = null;
      this.playing = null;
      this.#set({ ...IDLE, ...(replay ? {} : { shown: ball.seq }) });
      return;
    }
    this.playing = ball;
    this.rate = Math.max(1, this.scene.duration / budget);
    this.startedAt = this.now();
    this.cue = 0;
    this.clearTimer(this.watchdog);
    // If the browser stops drawing, the score must still come out on time.
    this.watchdog = this.setTimer(() => this.skip(), (this.scene.duration / this.rate) * 1000 + 1200);
    this.#set({ ...IDLE, playing: true, replay, cuts: this.view.cuts + 1, ...(replay ? {} : { shown: Math.max(this.view.shown, ball.seq - 1) }) });
    this.tick();
  }

  #still(ball) {
    this.#set({ ...IDLE, shown: Math.max(this.view.shown, ball.seq), still: true, call: this.callFor(ball), cuts: this.view.cuts + 1 });
    try {
      const scene = this.build(ball);
      this.stillFrame = scene.frame(Math.min(scene.duration, scene.reveal + 0.35));
    } catch { this.stillFrame = null; }
  }

  #stop(patch) {
    this.clearTimer(this.watchdog);
    this.scene = null;
    this.playing = null;
    this.stillFrame = null;
    this.#set({ ...IDLE, ...patch });
  }

  /** Called on every animation frame. Returns the frame to draw, or null for the idle scene. */
  tick() {
    if (!this.scene) {
      if (this.view.call && !this.view.still && this.now() > this.callUntil) this.#set({ call: null });
      return this.stillFrame ?? null;
    }
    const t = ((this.now() - this.startedAt) / 1000) * this.rate;
    const { scene, playing } = this;
    while (scene.cues[this.cue]?.t <= t) { this.sound(scene.cues[this.cue].sound); this.cue += 1; }
    const notes = scene.notes.filter((n) => n.t <= t);
    if (notes.length !== this.view.notes.length) this.#set({ notes });
    if (!this.view.call && t >= scene.reveal) this.#set({ call: scene.call });
    // The call comes first, then the score follows it.
    const counted = Math.min(scene.reveal + SCORE_LAG * this.rate, scene.duration);
    if (!this.view.replay && this.view.shown < playing.seq && t >= counted) this.#set({ shown: playing.seq });
    if (t < scene.duration) return scene.frame(t);
    const next = this.waiting;
    this.waiting = null;
    this.#stop({ call: scene.call }); // leave the call up a little longer over the idle scene
    this.callUntil = this.now() + CALL_LINGERS;
    if (next) this.#play(next.ball, next.gap);
    return this.scene?.frame(0) ?? null;
  }
}
const SCORE_LAG = 0.32;
const CALL_LINGERS = 900;
const IDLE = { playing: false, call: null, notes: [], still: false, replay: false };

/** The usual time between balls, from the balls themselves. */
export function usualGap(balls) {
  const recent = balls.slice(-7);
  const gaps = recent.slice(1).map((b, i) => b.ts - recent[i].ts).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor((gaps.length - 1) / 2)] : 10_000;
}
