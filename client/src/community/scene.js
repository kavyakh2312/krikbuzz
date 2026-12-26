import { middleOf } from '../../../shared/community/wheel.js';
import { buildScene, idleFrame } from '../stage/scene.js';

/*
 * Prepares the existing scenes for a real match. A scene is used as it is only when
 * what it shows was recorded. If not, a neutral version plays: the run-up, the ball
 * being bowled, and what is known, such as two runs or the umpire signalling four.
 * The ball isn't drawn once it reaches a bat whose shot nobody recorded.
 */
const AHEAD = 70; // the stage looks past the bowler, so only shots in front of us can be drawn
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const WAYS = { caught: 'Caught', bowled: 'Bowled', lbw: 'LBW', stumped: 'Stumped', 'run out': 'Run out', 'hit wicket': 'Hit wicket', obstructing: 'Obstructing the field', 'hit twice': 'Hit the ball twice', 'timed out': 'Timed out', 'retired out': 'Retired out' };

/** The words on the picture. They come only from the scored ball. */
export function wordsFor(b) {
  if (b.type === 'penalty') return { kind: 'extra', big: `+${b.runs}`, small: 'Penalty runs' };
  if (b.kind === 'dead') return { kind: 'dot', big: 'Dead ball', small: 'It doesn’t count' };
  if (b.type === 'out' && b.how === 'retired hurt') return { kind: 'dot', big: 'Retired', small: `${b.batter.name}, hurt` };
  if (b.wicket) return { kind: 'wicket', big: 'OUT', small: `${WAYS[b.wicket.type]}, ${b.wicket.player} ${b.wicket.runs}` };
  const { byes, legByes } = b.extras;
  const extra = byes ? plural(byes, 'bye') : legByes ? plural(legByes, 'leg bye') : '';
  if (b.kind === 'wide') return { kind: 'extra', big: 'WD', small: b.runs > 1 ? `Wide, ${b.runs} runs` : 'Wide' };
  if (b.kind === 'noball') {
    const free = b.freeNext ? 'Free hit next' : '';
    if (b.boundary) return { kind: b.boundary === 6 ? 'six' : 'four', big: b.boundary === 6 ? 'SIX' : 'FOUR', small: ['No-ball', free].filter(Boolean).join('. ') };
    return { kind: 'extra', big: 'NB', small: [b.batRuns ? `${b.batRuns} off the bat` : extra || 'No-ball', free].filter(Boolean).join('. ') };
  }
  if (b.boundary) return { kind: b.boundary === 6 ? 'six' : 'four', big: b.boundary === 6 ? 'SIX' : 'FOUR', small: b.batter.name };
  if (extra) return { kind: 'extra', big: String(byes || legByes), small: byes ? (byes === 1 ? 'Bye' : 'Byes') : legByes === 1 ? 'Leg bye' : 'Leg byes' };
  if (b.batRuns) return { kind: 'run', big: String(b.batRuns), small: `${b.batRuns === 1 ? 'Run' : 'Runs'}${b.source.overthrow ? ', with overthrows' : ''}` };
  return { kind: 'dot', big: '0', small: 'No run' };
}

/** The recorded direction, if this view can show it. */
function heading(shot) {
  if (shot?.touch !== 'hit') return null;
  const angle = shot.angle ?? (shot.sector == null ? null : middleOf(shot.sector));
  return angle !== null && Math.abs(angle) <= AHEAD ? angle : null;
}

/** Which scene to use, what to tell it, and how much of it is known. `null` when there is nothing to play. */
export function chooseScene(b) {
  if (b.type !== 'ball' || b.kind === 'dead') return null;
  const { ran, off, overthrow, short, deliberate } = b.source;
  const { shot } = b.source;
  const angle = heading(shot);
  const none = { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
  const plain = { ...b, wicket: null, boundary: 0, batRuns: 0, runs: 0, extras: none };
  const odd = overthrow || short > 0 || deliberate;
  /** The ball was played, and nobody said where: the batters run, or nobody does. */
  const running = (n, touched) => ({ ball: n ? { ...plain, batRuns: n, runs: n, play: { contact: 'hit', angle: 12 } } : { ...plain, play: { contact: 'blocked' } }, neutral: true, touched });
  const w = b.wicket;
  if (w) {
    if (['bowled', 'lbw', 'stumped', 'hit wicket'].includes(w.type)) return { ball: { ...plain, kind: b.kind, wicket: w, play: { contact: 'missed' } } };
    if (w.type === 'caught') {
      const by = w.by?.[0];
      const wide = shot?.touch === 'hit' ? Math.abs(shot.angle ?? middleOf(shot.sector)) : null; // how far round it went, if known
      if (by && by === b.bowler.id && (wide === null || wide <= 45)) return { ball: { ...plain, wicket: { ...w, text: 'c & b' }, play: { contact: 'hit', angle: 0 } } };
      if (by && by === b.keeper && (wide === null || wide > 90)) return { ball: { ...plain, wicket: { ...w, text: '' }, play: { contact: 'hit', angle: 180 } } };
      const catcher = by !== b.bowler.id && by !== b.keeper;
      return { ball: { ...plain, seq: 0, wicket: { ...w, text: '' }, play: { contact: 'hit', angle: angle ?? 15, air: true } }, neutral: angle === null || !catcher, touched: true };
    }
    if (w.type === 'run out') {
      if (b.kind === 'wide' || ['none', 'body'].includes(off)) return null;
      if (w.end !== 'striker') return running(ran, off === 'bat' || shot?.touch === 'hit');
      return { ball: { ...plain, kind: b.kind, batRuns: ran, wicket: w, play: { contact: 'hit', angle: angle ?? -25 } }, neutral: angle === null || odd, touched: off === 'bat' || shot?.touch === 'hit' };
    }
    return null; // obstructing the field, hit the ball twice
  }
  if (b.kind === 'wide') return odd || ran > 3 ? { ball: { ...plain, kind: 'wide', runs: 1 }, neutral: true } : { ball: { ...plain, kind: 'wide', runs: 1 + (ran || (b.source.boundary ? 4 : 0)) } };
  if (off === 'none' && (b.extras.byes || ran)) return { ball: { ...plain, kind: b.kind, extras: { ...none, byes: b.source.boundary && !overthrow ? 4 : Math.max(1, ran) }, play: { contact: 'missed' } }, neutral: odd };
  if (off === 'body' && ran && !b.source.boundary) return { ball: { ...plain, kind: b.kind, extras: { ...none, legByes: ran } }, neutral: true };
  if (off === 'body') return { ball: { ...plain, kind: b.kind, extras: { ...none, legByes: 1 } }, neutral: true, stand: true };
  if (odd) return { ...running(ran, off === 'bat'), ball: { ...running(ran).ball, kind: b.kind } };
  if (b.boundary) return { ball: { ...plain, kind: b.kind, boundary: b.boundary, batRuns: b.batRuns, play: { contact: 'hit', angle: angle ?? 20 } }, neutral: angle === null, touched: true };
  if (b.batRuns) return { ball: { ...plain, kind: b.kind, batRuns: b.batRuns, play: { contact: 'hit', angle: angle ?? 12 } }, neutral: angle === null, touched: true };
  if (['missed', 'left'].includes(shot?.touch)) return { ball: { ...plain, kind: b.kind, play: { contact: shot.touch } } };
  if (angle !== null) return { ball: { ...plain, kind: b.kind, play: { contact: 'hit', angle } } };
  return { ball: { ...plain, kind: b.kind, play: { contact: 'blocked' } }, neutral: true, touched: shot?.touch === 'hit' };
}

const PASSES = { slow: 2.19, quick: 0.93 }; // when a ball nobody touched goes by the bat

/** From the moment the ball reaches the bat, only the batters and the umpire carry on. */
function neutral(scene, { touched, stand }, quick) {
  const contact = scene.cues.find((c) => ['bat', 'pad'].includes(c.sound));
  const met = touched || contact?.sound === 'pad';
  const hit = (contact?.t ?? PASSES[quick ? 'quick' : 'slow']) - (met ? 0 : 0.1);
  const at = scene.frame(hit);
  const still = (p) => p.team === 'field' || (stand && p.role === 'batter');
  return {
    ...scene, cues: met ? scene.cues : scene.cues.filter((c) => c !== contact && c.sound !== 'gloves'),
    frame(t) {
      const f = scene.frame(t);
      if (t <= hit) return f;
      return { ...f, ball: null, cam: at.cam, rope: null, tracer: null, crowd: f.crowd && { ...f.crowd, at: undefined }, dust: [], people: f.people.map((p, i) => (still(p) ? at.people[i] : p)) };
    },
  };
}

/** Only as many in the field as the side has. Whoever goes to the ball stays. `null` when there is nobody to go. */
function sideOf(scene, side, times) {
  if (side >= 11) return scene;
  const first = scene.frame(0).people;
  const moves = new Set();
  for (const t of times) scene.frame(t).people.forEach((p, i) => { if (p.role === 'fielder' && Math.hypot(p.at[0] - first[i].at[0], p.at[1] - first[i].at[1]) > 0.5) moves.add(i); });
  const all = first.flatMap((p, i) => (p.role === 'fielder' ? [i] : []));
  const [bowler, ...rest] = all;
  const wanted = [bowler, ...rest.filter((i) => moves.has(i)), ...rest.filter((i) => !moves.has(i))];
  if (rest.filter((i) => moves.has(i)).length > side - 2) return null;
  const keep = new Set(wanted.slice(0, Math.max(1, side - 1)));
  return { ...scene, frame(t) { const f = scene.frame(t); return { ...f, people: f.people.filter((p, i) => p.role !== 'fielder' || keep.has(i)) }; } };
}

const x = (v) => (Array.isArray(v) && typeof v[0] === 'number' ? [-v[0], ...v.slice(1)] : v);
const pose = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === 'turn' && typeof v === 'number' ? -v : x(v)]));
/** The same picture for a left-hander: left and right change places, camera included. */
function mirrorFrame(f) {
  return {
    ...f, cam: { ...f.cam, x: 400 - f.cam.x }, dust: f.dust.map((d) => ({ ...d, at: x(d.at) })),
    ball: f.ball && { ...f.ball, at: x(f.ball.at), trail: f.ball.trail?.map(x) ?? null },
    rope: f.rope && { ...f.rope, phi: -f.rope.phi }, tracer: f.tracer && { ...f.tracer, points: f.tracer.points.map(x) },
    crowd: f.crowd && { ...f.crowd, at: f.crowd.at === undefined ? undefined : -f.crowd.at },
    people: f.people.map((p) => ({ ...p, at: x(p.at), ...(p.heading !== undefined && { heading: -p.heading }), pose: pose(p.pose), ...(p.carry && { carry: x(p.carry) }) })),
  };
}

/** The ground between balls, with this match's number of fielders and the batter's hand. */
export function idleFor({ side = 11, left = false } = {}) {
  return (t) => {
    const f = idleFrame(t);
    let spare = Math.max(1, side - 1);
    const few = { ...f, people: f.people.filter((p) => p.role !== 'fielder' || spare-- > 0) };
    return left ? mirrorFrame(few) : few;
  };
}

/** A timeline for one ball of a friendly match, in the shape the stage plays. */
export function sceneFor(b, { quick = false } = {}) {
  const call = wordsFor(b);
  const choice = chooseScene(b);
  const stillGround = () => { const frame = idleFor(b); return { type: 'call', call, duration: 1.6, reveal: 0.15, notes: [], cues: [], frame }; };
  if (!choice) return stillGround();
  const base = { ...buildScene(choice.ball, { quick }), call };
  if (b.kind === 'noball') base.notes = base.notes.map((n) => (n.text === 'Free hit' ? n : { ...n, text: 'No-ball' }));
  const times = [0.3, 0.5, 0.7, 0.85, 1].map((k) => base.duration * k);
  let scene = choice.neutral ? neutral(base, choice, quick) : base;
  scene = sideOf(scene, b.side, times) ?? sideOf(neutral(base, { ...choice, touched: true }, quick), b.side, times);
  if (!scene) return stillGround();
  if (!b.left) return scene;
  const { frame } = scene;
  return { ...scene, frame: (t) => mirrorFrame(frame(t)) };
}
