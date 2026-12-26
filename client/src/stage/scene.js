import { BAT, POSES, running } from './figure.js';
import { add, arc, chain, clamp, CREASE, dist, easeIn, easeOut, FAR_CREASE, keyed, lerp, linear, mix, project, ROPE, smooth, toRope, W } from './world.js';

/*
 * Turns a stored ball into a timeline: frame(t) says where everything is at
 * t seconds. It reads the ball and never changes it. No clock and no canvas,
 * so any moment can be drawn, tested or replayed.
 */
const RELEASE = 1.5;
const PACE = 25; // metres a second on screen, a little slower than life so the eye can follow
const HAND = [0.42, 18.9, 2];
const STRIKER = [-0.55, 1];
const PARTNER = [-1.75, 19.3];
const KEEPER = [0.98, -1.55];
const FIELD = [[6, 27], [-6.5, 26], [16, 16], [-17, 15], [14, 41], [-15, 42], [30, 30], [-31, 28], [24, 6]];
const HOME = { zoom: 1, x: 200, y: 125 };
const UMPIRE_IDLE = { at: [-0.62, 22.4], heading: Math.PI, pose: POSES.behind, team: 'umpire', role: 'umpire' };

const LABEL = { caught: 'Caught', bowled: 'Bowled', lbw: 'LBW', stumped: 'Stumped', 'run out': 'Run out', 'hit wicket': 'Hit wicket' };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The words that go with a ball. They come only from the scored result. */
export function callFor(b) {
  const free = b.kind === 'noball' ? 'Free hit next' : '';
  if (b.wicket) return { kind: 'wicket', big: 'OUT', small: `${LABEL[b.wicket.type]}, ${b.wicket.player} ${b.wicket.runs}` };
  if (b.kind === 'wide') return { kind: 'extra', big: 'WD', small: b.runs > 1 ? `Wide, ${b.runs} runs` : 'Wide' };
  if (b.kind === 'noball' && !b.boundary) return { kind: 'extra', big: 'NB', small: `${b.batRuns ? `${b.batRuns} off the bat. ` : ''}${free}` };
  if (b.boundary) return { kind: b.boundary === 6 ? 'six' : 'four', big: b.boundary === 6 ? 'SIX' : 'FOUR', small: free ? `No-ball. ${free}` : b.batter.name };
  if (b.extras.byes) return { kind: 'extra', big: String(b.extras.byes), small: plural(b.extras.byes, 'bye').slice(2).replace(/^b/, 'B') };
  if (b.extras.legByes) return { kind: 'extra', big: String(b.extras.legByes), small: plural(b.extras.legByes, 'leg bye').slice(2).replace(/^l/, 'L') };
  if (b.batRuns) return { kind: 'run', big: String(b.batRuns), small: plural(b.batRuns, 'run').slice(2) };
  return { kind: 'dot', big: '0', small: b.play?.contact === 'pad' ? 'Not out' : 'No run' };
}

/** Pick the scene from the result first, then how it was played. */
export function sceneType(b) {
  if (b.wicket) return b.wicket.type;
  if (b.kind === 'wide') return 'wide';
  if (b.boundary) return b.boundary === 6 ? 'six' : 'four';
  if (b.extras.byes) return 'byes';
  if (b.extras.legByes) return 'leg byes';
  if (b.batRuns) return 'runs';
  return b.play?.contact ?? 'blocked';
}

/** Impact runs slow for a moment, then catches up to normal time. */
const slowly = (t, depth = 0.62, over = 0.42) => Math.max(0, t) - depth * over * (1 - Math.exp(-Math.max(0, t) / over));

/** Release, one bounce on a length, and on to `to`. */
function delivery(to, bounceY = 6.4) {
  const bounceX = lerp(HAND[0], to[0], (HAND[1] - bounceY) / (HAND[1] - to[1])) * 0.9;
  const spot = [bounceX, bounceY, 0.05];
  const [a, b] = [(HAND[1] - bounceY) / PACE, (bounceY - to[1]) / PACE];
  return { T: a + b, bounceAt: a, spot, piece: [a + b, chain([[a, arc(HAND, spot, a)], [b, arc(spot, to, b)]])] };
}

const headingOf = (dx, dy) => Math.atan2(dx, dy);

/** Never show past the edge of the painted ground. */
const within = ({ zoom, x, y }) => ({ zoom, x, y: Math.min(y, 259 - 125 / zoom) });

export function buildScene(b, { quick = false } = {}) {
  const type = sceneType(b);
  const cut = quick ? RELEASE - 0.24 : 0; // short cut: join the ball as it is about to be bowled
  const plan = {
    b, quick, type,
    leg: quick ? 0.86 : 1.42, // seconds per run
    tail: quick ? 0.25 : 1.2,
    flight: [], // pieces of the ball's path, from release
    people: {}, // id -> (t, usual) => what that person does instead
    camera: [[0, HOME], [RELEASE - 0.1, { zoom: 1.04, x: 200, y: 129 }]],
    cues: [], dust: [], bat: [], notes: [],
    field: FIELD, tracer: null, rope: null, broken: null, crowd: null, holder: null, held: Infinity, lost: Infinity, reveal: 0, end: 0,
  };
  if (b.freeHit) plan.notes.push({ t: cut, text: 'Free hit' });
  DIRECT[type](plan);
  if (b.kind === 'noball') {
    plan.notes.push({ t: RELEASE + 0.2, text: 'No-ball' });
    if (!b.boundary) signal(plan, plan.reveal, 'noball');
  }

  const path = chain(plan.flight);
  const ballAt = (t) => path(t - RELEASE);

  /** A thin line through the air for lofted shots, so the arc can be read against the crowd. */
  function tracerAt(t) {
    if (!plan.tracer || t < plan.tracer.from) return null;
    const to = Math.min(t, plan.tracer.to);
    const fade = clamp(1 - (t - plan.tracer.to) / 0.8);
    if (!fade) return null;
    return { fade, points: Array.from({ length: 33 }, (_, i) => ballAt(lerp(plan.tracer.from, to, i / 32))) };
  }

  function frame(shown) {
    const t = shown + cut;
    const cast = { partner: partnerIdle(t), umpire: UMPIRE_IDLE, bowler: bowler(t), striker: striker(t, plan.bat), keeper: keeperIdle(t) };
    plan.field.forEach((at, i) => { cast[`f${i}`] = { at, heading: headingOf(-at[0], -at[1]), pose: ready(t, i), team: 'field', role: 'fielder' }; });
    for (const [id, act] of Object.entries(plan.people)) cast[id] = { ...cast[id], ...act(t, cast[id]) };

    let ball = null;
    if (t >= RELEASE && t < plan.lost + 0.12) {
      const held = t >= plan.held;
      const at = held && plan.holder ? mix(ballAt(plan.held), plan.holder(cast), smooth((t - plan.held) / 0.12)) : ballAt(t);
      const fast = held ? 0 : clamp((dist(at, ballAt(t - 0.02)) / 0.02 - 7) / 10) * (plan.streak ?? 1);
      ball = {
        at, held, spin: (t - RELEASE) * 21, fade: clamp(1 - (t - plan.lost) / 0.12),
        trail: fast > 0 ? Array.from({ length: 9 }, (_, i) => ballAt(Math.max(RELEASE, t - i * 0.014 * fast))) : null,
      };
    }
    const { broken, crowd } = plan;
    return {
      cam: within(keyed(plan.camera, t)), people: Object.values(cast), ball,
      broken: broken && t >= broken.t ? { t: broken.clock(t - broken.t), force: broken.force } : null,
      crowd: crowd && t > crowd.t ? { level: Math.min(1, (t - crowd.t) * 3) * clamp((crowd.t + crowd.for - t) * 1.2), at: crowd.at, side: crowd.side } : null,
      rope: plan.rope && t > plan.rope.t ? { phi: plan.rope.phi, t: t - plan.rope.t } : null,
      tracer: tracerAt(t),
      dust: plan.dust.map((d) => ({ ...d, t: t - d.t })),
    };
  }
  const shift = (list) => list.map((x) => ({ ...x, t: Math.max(0, x.t - cut) }));
  return { type, call: callFor(b), duration: plan.end - cut, reveal: plan.reveal - cut, notes: shift(plan.notes), cues: shift(plan.cues.filter((c) => c.t >= cut)), frame };
}

/** What the ground looks like between balls. Continues straight into a run-up. */
export function idleFrame(t) {
  const people = [
    partnerIdle(0), UMPIRE_IDLE, { ...bowler(0), pose: breathe(POSES.stand, t) },
    { at: STRIKER, pose: mix(BAT.stance, BAT.tap, tapping(t)), team: 'bat', role: 'batter' }, keeperIdle(t),
    ...FIELD.map((at, i) => ({ at, heading: headingOf(-at[0], -at[1]), pose: breathe(POSES.stand, t + i), team: 'field', role: 'fielder' })),
  ];
  return { cam: HOME, people, ball: null, broken: null, crowd: null, dust: [] };
}

const breathe = (pose, t) => ({ ...pose, neck: add(pose.neck, [0, 0, 0.008 * Math.sin(t * 1.9)]), head: add(pose.head, [0.012 * Math.sin(t * 0.7), 0, 0.01 * Math.sin(t * 1.9)]) });
const tapping = (t) => { const k = t % 3.2; return k < 0.9 ? Math.sin((k / 0.45) * Math.PI) ** 2 : 0; };
const ready = (t, i) => mix(POSES.stand, POSES.ready, smooth((t - 0.5 - i * 0.03) / 0.7));
const partnerIdle = (t) => ({ at: [PARTNER[0], PARTNER[1] - 0.9 * smooth((t - 1.1) / 0.7)], heading: Math.PI, pose: POSES.stand, carry: [0.1, 0.35, -0.93], team: 'bat', role: 'batter' });
const keeperIdle = (t) => ({ at: KEEPER, heading: -0.12, pose: breathe(POSES.crouch, t), team: 'field', role: 'keeper' });

function bowler(t) {
  const u = t - RELEASE;
  const y = u < 0 ? lerp(19.6, 32.5, (-u / RELEASE) ** 0.9) : 19.6 - 3 * easeOut(u / 1);
  const at = [0.62 + 1.7 * smooth((y - 20) / 11), y]; // angles in, clear of the umpire
  const run = running(((32.5 - y) / 2.3) * Math.PI * 2 + 0.6);
  const action = [
    [-0.36, run],
    [-0.2, { hip: [0, 0, 0.98], neck: [0.02, -0.04, 1.5], head: [-0.02, 0.04, 1.68], hl: [-0.1, 0.22, 2], hr: [0.24, -0.24, 1.02], fl: [-0.08, 0.36, 0.42], fr: [0.1, -0.12, 0.06], turn: -0.9 }],
    [-0.08, { hip: [0, 0.02, 0.92], neck: [-0.02, 0.06, 1.44], head: [-0.08, 0.13, 1.61], hl: [-0.24, 0.36, 1.5], hr: [0.24, -0.42, 1.72], fl: [-0.08, 0.56, 0.06], fr: [0.1, -0.5, 0.02], turn: -0.5 }],
    [0, { hip: [0, 0.08, 0.88], neck: [-0.05, 0.2, 1.38], head: [-0.13, 0.28, 1.54], hl: [-0.26, 0.1, 1.05], hr: [0.16, 0.14, 2.02], fl: [-0.08, 0.56, 0], fr: [0.1, -0.56, 0.05], turn: 0.1 }, linear],
    [0.09, { hip: [0, 0.18, 0.86], neck: [-0.06, 0.42, 1.28], head: [-0.1, 0.55, 1.4], hl: [-0.28, -0.1, 1.05], hr: [0.06, 0.86, 1.3], fl: [-0.08, 0.4, 0], fr: [0.1, -0.4, 0.25], turn: 0.5 }, linear],
    [0.24, { hip: [0, 0.14, 0.84], neck: [-0.04, 0.44, 1.2], head: [-0.05, 0.6, 1.32], hl: [-0.3, -0.2, 1.1], hr: [-0.22, 0.6, 0.72], fl: [-0.08, 0, 0], fr: [0.08, 0.42, 0.2], turn: 0.6 }],
    [0.6, running(5.2, { lean: 0.6 })],
    [1.05, POSES.ready],
  ];
  return { at, heading: Math.PI, pose: u < -0.36 ? run : keyed(action, u), team: 'field', role: 'fielder' };
}

/** The striker's keys are [time, pose name]; before them he taps, waits and lifts the bat. */
function striker(t, keys) {
  const lift = RELEASE + 0.34;
  const base = [[RELEASE - 0.5, BAT.stance], [RELEASE - 0.1, BAT.tap], [lift, BAT.lift]];
  const pose = t < RELEASE - 0.5 ? mix(BAT.stance, BAT.tap, tapping(t)) : keyed([...base, ...keys.map(([at, name, ease]) => [at, BAT[name], ease])], t);
  return { at: STRIKER, pose, team: 'bat', role: 'batter' };
}

const swing = (contact, hit, finish) => [[contact - 0.1, 'down', easeIn], [contact, hit, linear], [contact + 0.26, finish, easeOut]];


/* ---- Building blocks shared by the scenes ---- */

/** Where a stored angle points on this stage. Wide angles are drawn in, so the shot stays in front of us. */
function aim(angle) {
  const a = 0.74 * Math.sin((clamp(angle, -70, 70) / 70) * (Math.PI / 2));
  return [Math.sin(a), Math.cos(a)];
}
const along = (p, d, r, z = 0) => [p[0] + d[0] * r, p[1] + d[1] * r, z];
const BAT_POINT = [-0.1, 1.72, 0.5];

/** Bowl to a point and return when the ball gets there. */
function bowlTo(plan, to, bounceY) {
  const d = delivery(to, bounceY);
  plan.flight.push(d.piece);
  plan.dust.push({ t: RELEASE + d.bounceAt, at: d.spot, power: 0.7 });
  return RELEASE + d.T;
}
function bowlToBat(plan, hit, finish) {
  const c = bowlTo(plan, BAT_POINT);
  plan.bat.push(...swing(c, hit, finish), [c + 1.5, finish], [c + 2.2, 'slump']);
  plan.people.keeper = (t, usual) => ({ pose: mix(usual.pose, POSES.ready, smooth((t - c - 0.5) / 0.5)) });
  plan.cues.push({ t: c, sound: 'bat' });
  return c;
}

/** Along the ground: a few dying hops, losing speed all the way. */
function roll(from, d, R, T, { k = 1.5, hop = 1 } = {}) {
  const far = (t) => (R * (1 - Math.exp((-k * t) / T))) / (1 - Math.exp(-k));
  const height = chain([
    [0.26, arc([0, 0, from[2]], [0, 0, 0.04], 0.26, 6)],
    ...[0.42, 0.3, 0.2, 0.12].map((h) => [h * hop, arc([0, 0, 0.04], [0, 0, 0.04], h * hop, 12)]),
    [1, () => [0, 0, 0.04]],
  ]);
  return { at: (t) => along(from, d, far(Math.min(t, T)), height(t)[2]), when: (r) => (-T / k) * Math.log(1 - (r / R) * (1 - Math.exp(-k))) };
}

/** Pull back and drift towards where the ball is going, without losing the pitch. */
function follow(plan, t, to, zoom, over = 0.85, keep = [105, 262]) {
  const half = W / 2 / zoom;
  const off = project(to).x - W / 2;
  const x = W / 2 + Math.sign(off) * Math.max(0, Math.abs(off) - (half - 62));
  plan.camera.push([t, plan.camera.at(-1)[1]], [t + over, { zoom, x: clamp(x, Math.max(half - 420, keep[1] - half), Math.min(820 - half, keep[0] + half)), y: 250 - 125 / zoom }]);
}
function closeUp(plan, t, over, point, zoom, dy = 0) {
  const p = project(point);
  plan.camera.push([Math.max(t, plan.camera.at(-1)[0]), plan.camera.at(-1)[1]], [t + over, { zoom, x: p.x, y: p.y + dy }]);
}

/** Set the field so nobody is standing in the way of a shot that got past them. */
function clearTheWay(plan, d) {
  plan.field = FIELD.map(([x, y]) => {
    const off = (x - BAT_POINT[0]) * d[1] - (y - BAT_POINT[1]) * d[0]; // sideways from the line of the shot
    const room = 6.5;
    if (Math.abs(off) >= room) return [x, y];
    const push = (off < 0 ? -room : room) - off;
    return [x + d[1] * push, y - d[0] * push];
  });
}
const nearest = (plan, p) => plan.field.map((f, i) => [dist(f, p.slice(0, 2)), i]).sort((a, b) => a[0] - b[0])[0][1];

/** Someone runs from `from` to `to`, arriving at `end`, then does `then(t)`. */
function sprint(from, to, begin, end, then) {
  const metres = dist(from, to);
  const heading = headingOf(to[0] - from[0], to[1] - from[1]);
  return (t, usual) => {
    if (t <= begin) return {};
    const k = smooth((t - begin) / (end - begin));
    const at = [lerp(from[0], to[0], k), lerp(from[1], to[1], k)];
    const run = running(((k * metres) / 2.3) * Math.PI * 2, { lean: 0.6 + 0.6 * Math.sin(k * Math.PI) });
    const pose = metres < 0.6 ? usual.pose : mix(mix(usual.pose, run, smooth((t - begin) / 0.18)), POSES.ready, smooth((t - end + 0.12) / 0.2));
    const move = { at, heading: metres < 0.6 ? usual.heading : heading, pose };
    return t > end - 0.2 && then ? { ...move, ...then(t, move) } : move;
  };
}

/** Collect the ball at `pick` and throw it in: at a target, or back to the bowler, who takes it. */
function gather(plan, ballStop, d, begin, pick, T, target) {
  if (!target) {
    const at = [0.62, 16.6];
    const hands = { ...POSES.stand, hl: [-0.06, 0.4, 1.12], hr: [0.08, 0.4, 1.12] };
    const got = pick + 0.36 + T;
    const facing = headingOf(ballStop[0] - at[0], ballStop[1] - at[1]);
    const way = facing > 0 ? facing : facing + 2 * Math.PI; // turn the short way round from facing us
    target = handOf({ at, heading: facing, pose: hands });
    plan.people.bowler = (t, usual) => ({ heading: lerp(usual.heading, way, smooth((t - pick) / 0.4)), pose: mix(usual.pose, hands, smooth((t - pick - 0.1) / 0.4)) });
    plan.held = got;
    plan.holder = (cast) => handOf(cast.bowler);
  }
  const spot = [ballStop[0] + d[0] * 0.5, ballStop[1] + d[1] * 0.5];
  const back = headingOf(target[0] - spot[0], target[1] - spot[1]);
  const id = nearest(plan, spot);
  plan.people[`f${id}`] = sprint(plan.field[id], spot, begin, pick - 0.06, (t, m) => ({
    heading: back,
    pose: keyed([[pick - 0.2, m.pose], [pick, POSES.pickup], [pick + 0.24, POSES.throwBack], [pick + 0.36, POSES.throwEnd, linear], [pick + 0.8, POSES.stand]], t),
  }));
  const hand = [spot[0], spot[1], 1.75];
  plan.flight.push([0.36, (t) => mix(ballStop, hand, smooth(t / 0.34))], [T, arc(hand, target, T, 8)]);
}

/** A batter's movement as [[time, y], ...], running between those points. */
function runBetween(x, keys) {
  const total = [0];
  for (let i = 1; i < keys.length; i += 1) total.push(total[i - 1] + Math.abs(keys[i][1] - keys[i - 1][1]));
  return (t, usual) => {
    const [begin] = keys[0];
    if (t <= begin) return {};
    const i = Math.min(keys.length - 1, Math.max(1, keys.findIndex(([at]) => t < at) === -1 ? keys.length - 1 : keys.findIndex(([at]) => t < at)));
    const [[t0, y0], [t1, y1]] = [keys[i - 1], keys[i]];
    const k = smooth((t - t0) / (t1 - t0));
    const way = y1 >= y0 ? 0 : Math.PI;
    const last = i === keys.length - 1;
    const turned = !last && k > 0.94 ? smooth((k - 0.94) / 0.06) * 0.5 : 0;
    const entering = i > 1 && k < 0.06 ? 0.5 - smooth(k / 0.06) * 0.5 : 0;
    const flip = (way === 0 ? 1 : -1) * Math.PI * (turned - entering);
    const metres = total[i - 1] + Math.abs(y1 - y0) * k;
    const stretch = smooth((k - 0.8) / 0.14) * (last ? 1 - smooth((t - t1 + 0.05) / 0.35) : 1);
    const run = running((metres / 2.3) * Math.PI * 2, { lean: 1.1 + 0.9 * stretch, bat: true });
    let pose = mix(letGo(usual), run, smooth((t - begin) / 0.28));
    pose = { ...pose, hr: mix(pose.hr, [0.2, 0.72, 0.62], stretch), hip: add(pose.hip, [0, 0, -0.12 * stretch]) };
    if (last) pose = mix(pose, POSES.stand, smooth((t - t1) / 0.35));
    const down = [0.08, 0.5, -0.86];
    return {
      at: [mix(usual.at[0], x, smooth((t - begin) / 0.6)), lerp(y0, y1, k)], heading: way + flip, pose,
      carry: mix(mix(usual.pose.dir ?? usual.carry, down, smooth((t - begin) / 0.28)), [0.02, 0.92, -0.38], stretch),
    };
  };
}
/** From two hands on the bat to one, so a shot flows into a run. */
function letGo({ pose }) {
  if (!pose.grip) return pose;
  const { grip, dir, ...rest } = pose;
  return { ...rest, hl: add(grip, dir.map((v) => v * 0.04)), hr: add(grip, dir.map((v) => v * 0.16)) };
}
const [NEAR_IN, FAR_IN] = [CREASE - 0.2, FAR_CREASE + 0.2];

/** `n` completed runs. Returns when the last one is finished. */
function completeRuns(plan, n, start) {
  const ends = (first, second) => Array.from({ length: n + 1 }, (_, i) => [start + i * plan.leg, i % 2 ? second : first]);
  plan.people.striker = runBetween(-0.95, ends(STRIKER[1], FAR_IN));
  plan.people.partner = runBetween(-1.8, ends(PARTNER[1] - 0.9, NEAR_IN));
  return start + n * plan.leg;
}

/** Gloves out to a point in the world, for a keeper taking the ball. */
function keeperTakes(plan, point, when, at = KEEPER, then) {
  plan.people.keeper = (t, usual) => {
    const k = smooth((t - when + 0.34) / 0.3);
    const here = mix(KEEPER, at, k);
    const [dx, dy] = [point[0] - here[0], point[1] - here[1]];
    const [s, c] = [Math.sin(usual.heading), Math.cos(usual.heading)];
    const local = [dx * c - dy * s, dx * s + dy * c, point[2]];
    const reach = { ...POSES.crouch, hip: [local[0] * 0.25, -0.16, 0.5], neck: [local[0] * 0.45, 0.1, 0.94], head: [local[0] * 0.5, 0.2, 1.11], hl: add(local, [-0.07, -0.04, 0]), hr: add(local, [0.07, -0.04, 0]) };
    const out = { at: here, pose: mix(usual.pose, reach, k) };
    return then ? { ...out, ...then(t, out) } : out;
  };
}

const lift = (pose, h) => ({ ...pose, hip: add(pose.hip, [0, 0, h]), neck: add(pose.neck, [0, 0, h]), head: add(pose.head, [0, 0, h]), hl: add(pose.hl, [0, 0, h]), hr: add(pose.hr, [0, 0, h]), fl: add(pose.fl, [0, 0, h]), fr: add(pose.fr, [0, 0, h]) });
const jumping = (t, since) => lift(POSES.cheer, 0.22 * Math.abs(Math.sin((t - since) * 6.2)) * Math.exp(-(t - since) * 0.7));

/** The fielding side reacts to a wicket. */
function celebrate(plan, when, skip = []) {
  for (const id of ['bowler', 'keeper', 'f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']) {
    if (skip.includes(id)) continue;
    const before = plan.people[id];
    const delay = id === 'bowler' ? 0 : id === 'keeper' ? 0.12 : 0.15 + 0.06 * Number(id[1]);
    plan.people[id] = (t, usual) => {
      const now = { ...usual, ...before?.(t, usual) };
      // The keeper steps aside, so the broken wicket stays in view.
      const at = id === 'keeper' ? mix(now.at, [Math.max(now.at[0], 1.75), now.at[1] - 0.1], smooth((t - when - delay) / 0.5)) : now.at;
      return t < when + delay ? now : { ...now, at, pose: mix(now.pose, jumping(t, when + delay), smooth((t - when - delay) / 0.22)) };
    };
  }
  plan.cues.push({ t: when, sound: 'cheer' });
  plan.crowd = { t: when, for: 2.6, side: 'field' };
}

/** Cut to the umpire for the decision, which is when the result becomes official. */
function signal(plan, t, name, { raise = 0.3 } = {}) {
  const over = plan.quick ? 0.25 : 0.5;
  closeUp(plan, t, over, [-0.25, 22, 1.2], 1.95);
  const up = t + over * 0.6 + (plan.quick ? raise * 0.3 : raise);
  plan.people.umpire = (now, usual) => {
    const pose = name === 'not out'
      ? { ...usual.pose, head: add(usual.pose.head, [0.045 * Math.sin((now - up) * 13) * clamp((now - up) * 5) * clamp((up + 0.95 - now) * 4), 0, 0]) }
      : mix(usual.pose, POSES[name], smooth((now - up) / 0.3));
    return { pose, finger: name === 'out' && now > up + 0.1 };
  };
  plan.reveal = up + (plan.quick ? 0.2 : 0.32);
  plan.end = plan.reveal + (plan.quick ? 0.3 : 0.8) + plan.tail * 0.6;
}

function breakWicket(plan, t, force) {
  const [depth, over] = plan.quick ? [0.4, 0.25] : [0.62, 0.42];
  plan.broken = { t, force, clock: (x) => slowly(x, depth, over) };
  plan.cues.push({ t, sound: 'stumps' });
  plan.dust.push({ t, at: [0.04, 0, 0.75], power: 1.5 * force });
  celebrate(plan, t + (plan.quick ? 0.2 : 0.45));
  plan.reveal = t + (plan.quick ? 0.28 : 0.6);
  plan.end = plan.reveal + (plan.quick ? 0.35 : 0.95) + plan.tail;
}

/** Past the bat and into the gloves. Returns when it passes the bat. */
function throughToKeeper(plan, gloves, at) {
  const end = bowlTo(plan, gloves, 5.6);
  keeperTakes(plan, gloves, end, at);
  plan.held = end;
  plan.holder = (cast) => handOf(cast.keeper);
  return { pass: end - (1.72 - gloves[1]) / PACE, end };
}

/** Beats everyone and runs away behind the wicket, which is behind us. */
function pastEveryone(plan, x) {
  const end = bowlTo(plan, [x, -0.4, 0.62], 5.6);
  plan.flight.push([0.42, arc([x, -0.4, 0.62], [x * 1.5, -10.2, 0.5], 0.42)]);
  plan.lost = end + 0.36;
  keeperTakes(plan, [x * 0.8 + 0.2, -1.2, 0.5], end + 0.06, [clamp(x, 0.9, 1.6), -1.5]);
  return end;
}

/* ---- One scene for each way a ball can go ---- */

const DIRECT = {
  bowled(plan) {
    const at = [0.045, 0.02, 0.6];
    const hit = bowlTo(plan, at, 5.6);
    breakWicket(plan, hit, 1);
    const { clock } = plan.broken;
    const gone = arc(at, [0.8, -4.6, 0.05], 0.75, 5);
    plan.flight.push([1.6, (t) => gone(Math.min(0.75, clock(t) * 1.15))]);
    plan.lost = hit + 1.05;
    plan.bat.push(...swing(hit - 0.07, 'drive', 'driveEnd'), [hit + 0.75, 'driveEnd'], [hit + 1.35, 'slump']);
    plan.camera.push([hit, { zoom: 1.4, x: 203, y: 161 }], [hit + 1.6, { zoom: 1.47, x: 203, y: 164 }, easeOut]);
  },

  lbw(plan) {
    const c = padded(plan);
    appeal(plan, c);
    signal(plan, c + (plan.quick ? 0.3 : 0.75), 'out', { raise: 0.55 });
    plan.cues.push({ t: plan.reveal, sound: 'cheer' });
    plan.crowd = { t: plan.reveal, for: 2, side: 'field' };
  },
  pad(plan) {
    const c = padded(plan);
    appeal(plan, c);
    signal(plan, c + (plan.quick ? 0.3 : 0.75), 'not out', { raise: 0.45 });
  },

  caught(plan) {
    const { b, quick } = plan;
    if (/^c & b/.test(b.wicket.text)) {
      const c = bowlToBat(plan, 'drive', 'driveEnd');
      const hands = [0.6, 15.9, 1.05];
      plan.flight.push([0.44, arc(BAT_POINT, hands, 0.44)]);
      const got = c + 0.44;
      plan.held = got;
      plan.people.bowler = (t, usual) => ({ at: [usual.at[0], Math.max(usual.at[1], 16.4)], pose: mix(usual.pose, { ...POSES.ready, hl: [-0.05, 0.5, 1.02], hr: [0.08, 0.5, 1.02] }, smooth((t - got + 0.2) / 0.18)) });
      plan.holder = (cast) => handOf(cast.bowler);
      closeUp(plan, c + 0.05, 0.6, [0.5, 16.4, 1.1], 1.75);
      return caughtAt(plan, got);
    }
    if (Math.abs(b.play?.angle ?? 0) > 90) {
      const c = bowlToBat(plan, 'block', 'block');
      const gloves = [0.86, -1.12, 0.66];
      plan.flight.push([0.15, arc(BAT_POINT, gloves, 0.15)]);
      const got = c + 0.15;
      keeperTakes(plan, gloves, got);
      plan.held = got;
      plan.holder = (cast) => handOf(cast.keeper);
      closeUp(plan, c - 0.2, 0.55, [0.45, -0.4, 0.9], 1.32);
      return caughtAt(plan, got);
    }
    const c = bowlToBat(plan, 'loft', 'loftEnd');
    const d = aim(b.play?.angle ?? 15);
    const style = b.seq % 3; // waits under it, takes it on the run, or dives
    const R = style === 2 ? 29 : style === 1 ? 26 : toRope(BAT_POINT, d) - 2.2;
    const T = quick ? 1.15 : 2.15;
    const spot = along(BAT_POINT, d, R, [1.78, 1.25, 0.36][style]);
    plan.flight.push([T, arc(BAT_POINT, spot, T, 46 / (T * T))]);
    const got = c + T;
    const id = nearest(plan, spot);
    const home = plan.field[id];
    const [ux, uy] = [spot[0] - home[0], spot[1] - home[1]].map((v) => v / (dist(home, spot.slice(0, 2)) || 1));
    const stand = style === 2 ? [spot[0] - ux * 0.6, spot[1] - uy * 0.6] : [spot[0], spot[1] + 0.2];
    const pose = [POSES.high, { ...POSES.stand, hl: [-0.06, 0.42, 1.22], hr: [0.08, 0.42, 1.22] }, POSES.dive][style];
    const back = headingOf(-spot[0], -spot[1]);
    plan.people[`f${id}`] = sprint(home, stand, c + (quick ? 0.05 : 0.3), got - (style ? 0.02 : 0.35), (t, m) => ({
      heading: style === 2 ? headingOf(ux, uy) : lerp(m.heading, back, 0) + (back - m.heading) * smooth((t - got + 0.5) / 0.3),
      pose: mix(m.pose, pose, smooth((t - got + 0.24) / 0.2)),
    }));
    plan.holder = (cast) => handOf(cast[`f${id}`]);
    plan.held = got;
    plan.tracer = { from: c, to: got };
    follow(plan, c - 0.15, spot, 0.66, quick ? 0.4 : 0.7);
    closeUp(plan, got - (quick ? 0.35 : 0.65), quick ? 0.4 : 0.75, [spot[0], spot[1], 1.4], 1.75);
    return caughtAt(plan, got);
  },

  'run out'(plan) {
    const { b, leg, quick } = plan;
    const c = bowlToBat(plan, 'drive', 'drive');
    const d = aim(b.play?.angle ?? -25);
    const start = c + 0.18;
    const done = b.batRuns; // runs completed before the fatal one
    const strikerOut = b.wicket.playerId === b.batter.id;
    // Whoever is out is always beaten at the near end: arriving there, or sent back to it.
    const arriving = strikerOut === (done % 2 === 1);
    const mark = start + done * leg;
    const hit = mark + leg * (arriving ? 0.86 : 1.2);
    const path = (far) => { // `far` says which end this batter began at
      const ends = Array.from({ length: done + 1 }, (_, i) => [start + i * leg, (i % 2 === 1) !== far ? FAR_IN : NEAR_IN]);
      ends[0][1] = far ? PARTNER[1] - 0.9 : STRIKER[1];
      const near = ends.at(-1)[1] < 10;
      const victim = far !== strikerOut;
      if (arriving) return [...ends, victim ? [hit + 0.22, 0.4] : [mark + leg, near ? FAR_IN : NEAR_IN]];
      const turn = near ? 7.4 : 13;
      return [...ends, [mark + leg * 0.52, turn], victim ? [hit + 0.26, 0.5] : [mark + leg * 1.1, near ? NEAR_IN : FAR_IN]];
    };
    plan.people.striker = runBetween(-0.72, path(false));
    plan.people.partner = runBetween(-1.7, path(true));
    const T = quick ? 0.4 : 0.62;
    const pick = hit - T - 0.36;
    const shot = roll(BAT_POINT, d, quick ? 13 : 17, pick - c, { k: 1.7 });
    plan.flight.push([pick - c, shot.at]);
    gather(plan, shot.at(pick - c), d, c + 0.1, pick, T, [0.03, 0.03, 0.62]);
    plan.flight.push([0.7, arc([0.03, 0.03, 0.62], [0.9, -3.2, 0.05], 0.7, 6)]);
    plan.people.keeper = (t, usual) => ({ at: mix(KEEPER, [1.35, -1.2], smooth((t - c - 0.2) / 0.5)), pose: mix(usual.pose, POSES.ready, smooth((t - c - 0.2) / 0.4)) });
    follow(plan, c + 0.05, shot.at(pick - c), 0.82, quick ? 0.4 : 0.7);
    closeUp(plan, pick + 0.3, T + 0.05, [-0.1, 0, 0.9], 1.36);
    breakWicket(plan, hit, 0.8);
  },

  stumped(plan) {
    const gloves = [0.66, -0.62, 0.62];
    const at = [0.86, -1.02];
    const { pass, end } = throughToKeeper(plan, gloves, at);
    const off = end + (plan.quick ? 0.22 : 0.34);
    plan.people.striker = (t) => ({ at: [STRIKER[0], STRIKER[1] + 1.15 * smooth((t - pass + 0.5) / 0.42)] });
    plan.bat.push(...swing(pass, 'drive', 'drive'), [off + 0.5, 'drive'], [off + 1.1, 'slump']);
    const sweep = (t) => mix(gloves, [0.17, 0, 0.84], easeIn((t - end - 0.06) / (off - end - 0.06)));
    plan.people.keeper = (t, usual) => {
      const here = mix(KEEPER, at, smooth((t - pass + 0.6) / 0.5));
      const p = sweep(t);
      const local = [p[0] - here[0], p[1] - here[1], p[2]];
      const reach = { ...POSES.crouch, hip: [local[0] * 0.2, -0.12, 0.6], neck: [local[0] * 0.5, 0.14, 1.04], head: [local[0] * 0.55, 0.24, 1.2], hl: add(local, [-0.06, -0.04, 0]), hr: add(local, [0.07, -0.04, 0]) };
      return { at: here, heading: 0, pose: mix(usual.pose, reach, smooth((t - end + 0.3) / 0.26)) };
    };
    plan.holder = (cast) => handOf(cast.keeper);
    closeUp(plan, pass - 0.2, 0.55, [0.12, 0, 0.85], 1.45);
    breakWicket(plan, off, 0.6);
  },

  'hit wicket'(plan) {
    const { pass } = throughToKeeper(plan, [0.9, -1.15, 0.95]);
    const hit = pass + 0.3;
    plan.bat.push([pass - 0.1, 'down', easeIn], [pass + 0.02, 'loft', linear], [hit, 'overbalance'], [hit + 0.5, 'overbalance'], [hit + 1.2, 'slump']);
    closeUp(plan, pass - 0.1, 0.5, [0, 0, 0.85], 1.42);
    breakWicket(plan, hit, 0.65);
  },

  blocked(plan) {
    const c = bowlToBat(plan, 'block', 'block');
    const shot = roll(BAT_POINT, aim(18), 4.4, 1.15, { k: 2.6, hop: 0.7 });
    plan.flight.push([1.15, shot.at]);
    quiet(plan, c + 0.55);
  },
  missed(plan) {
    const { pass, end } = throughToKeeper(plan, [0.86, -1.12, 0.66]);
    plan.bat.push(...swing(pass, 'drive', 'drive'), [end + 0.8, 'drive'], [end + 1.4, 'slump']);
    plan.cues.push({ t: end, sound: 'gloves' });
    quiet(plan, end + 0.2);
  },
  left(plan) {
    const { pass, end } = throughToKeeper(plan, [1.12, -1.12, 0.72]);
    plan.bat.push([pass - 0.12, 'leave'], [end + 0.8, 'leave'], [end + 1.3, 'slump']);
    plan.cues.push({ t: end, sound: 'gloves' });
    quiet(plan, end + 0.2);
  },
  /** Hit, but straight to someone. */
  hit(plan) {
    const c = bowlToBat(plan, 'drive', 'driveEnd');
    const d = aim(plan.b.play.angle);
    const T = plan.quick ? 0.75 : 1.15;
    const shot = roll(BAT_POINT, d, 19, T, { k: 0.8 });
    plan.flight.push([T, shot.at]);
    gather(plan, shot.at(T), d, c + 0.1, c + T, 0.7);
    follow(plan, c + 0.05, shot.at(T), 0.86, 0.7);
    plan.people.partner = (t, usual) => ({ at: [usual.at[0], usual.at[1] - 1.3 * Math.sin(clamp((t - c) / 1.6) * Math.PI)] });
    quiet(plan, c + T + 0.05);
  },

  runs(plan) {
    const { b, leg, quick } = plan;
    const n = b.batRuns;
    const c = bowlToBat(plan, 'drive', 'driveEnd');
    const d = aim(b.play?.angle ?? 12);
    clearTheWay(plan, d);
    const done = completeRuns(plan, n, c + (quick ? 0.12 : 0.24));
    const T = quick ? 0.5 : 0.8;
    const pick = Math.max(c + 0.6, done + 0.12 - T - 0.36);
    const R = [18, 28, 36][Math.min(n, 3) - 1];
    const shot = roll(BAT_POINT, d, R, pick - c, { k: 1.2 + 0.35 * n });
    plan.flight.push([pick - c, shot.at]);
    gather(plan, shot.at(pick - c), d, c + 0.15, pick, T);
    follow(plan, c + 0.05, shot.at(pick - c), [0.84, 0.76, 0.7][Math.min(n, 3) - 1], quick ? 0.45 : 0.9, [72, 262]);
    plan.reveal = done;
    plan.end = done + (quick ? 0.25 : 0.5) + plan.tail * 0.7;
  },

  four(plan) {
    const { b, quick } = plan;
    const c = bowlToBat(plan, 'drive', 'driveEnd');
    const d = aim(b.play?.angle ?? 20);
    clearTheWay(plan, d);
    const rope = toRope(BAT_POINT, d);
    const R = rope + 3;
    let cross;
    let T;
    if (b.play?.air) { // over the infield, then bounces away
      const [up, on] = quick ? [0.75, 0.55] : [1.25, 0.95];
      const pitch = along(BAT_POINT, d, rope * 0.68, 0.05);
      const rest = roll(pitch, d, R - rope * 0.68, on, { k: 0.9, hop: 1.5 });
      plan.flight.push([up, arc(BAT_POINT, pitch, up, 26 / (up * up))], [on, (t) => { const p = rest.at(t); return t < 0.26 ? [p[0], p[1], 0.05 + 2.4 * (t / 0.26) * (1 - t / 0.26)] : p; }]);
      plan.dust.push({ t: c + up, at: pitch, power: 1.6 });
      cross = c + up + rest.when(rope * 0.32);
      T = up + on;
    } else {
      T = quick ? 1.2 : 2;
      const shot = roll(BAT_POINT, d, R, T, { k: 0.95, hop: 1.25 });
      plan.flight.push([T, shot.at]);
      cross = c + shot.when(rope);
    }
    const board = chain(plan.flight)(c - RELEASE + T); // wherever in its bounce it meets the boards
    plan.flight.push([0.55, arc(board, along(BAT_POINT, d, R - 1.1, 0.04), 0.55, 9)]);
    // The nearest fielder gives chase and never gets there.
    const id = nearest(plan, along(BAT_POINT, d, rope * 0.8));
    const [sx, sy] = plan.field[id];
    const goal = along(BAT_POINT, d, rope - 3.4).slice(0, 2);
    plan.people[`f${id}`] = sprint([sx, sy], [lerp(sx, goal[0], 0.86), lerp(sy, goal[1], 0.86)], c + 0.15, cross + 0.35);
    follow(plan, c + 0.05, along(BAT_POINT, d, rope), 0.72, quick ? 0.55 : 1);
    boundary(plan, cross, 1.7);
    plan.rope = { t: cross, phi: phiOf(along(BAT_POINT, d, rope)) };
    if (b.play?.air) plan.tracer = { from: c, to: cross };
    plan.people.umpire = (t, usual) => ({ pose: t < cross + 0.3 ? usual.pose : mix(usual.pose, { ...POSES.noball, hr: [0.45 * Math.cos((t - cross) * 7), 0.45, 1.3] }, smooth((t - cross - 0.3) / 0.3)) });
  },

  six(plan) {
    const { b, quick } = plan;
    const c = bowlToBat(plan, 'loft', 'loftEnd');
    const d = aim(b.play?.angle ?? -15);
    const rope = toRope(BAT_POINT, d);
    const seat = along(BAT_POINT, d, rope + 10.5, 5.2);
    const T = quick ? 1.35 : 2.45;
    plan.flight.push([T, arc(BAT_POINT, seat, T, 61 / (T * T))]);
    const land = c + T;
    plan.streak = 2.4;
    plan.lost = land;
    plan.tracer = { from: c, to: land };
    follow(plan, c - 0.22, seat, 0.61, quick ? 0.4 : 0.72);
    const id = nearest(plan, along(BAT_POINT, d, rope));
    const [sx, sy] = plan.field[id];
    const under = along(BAT_POINT, d, rope - 2).slice(0, 2);
    plan.people[`f${id}`] = sprint([sx, sy], [lerp(sx, under[0], 0.8), lerp(sy, under[1], 0.8)], c + 0.4, land - 0.3);
    boundary(plan, land - 0.06, 2.4, phiOf(seat));
    plan.people.umpire = (t, usual) => ({ pose: mix(usual.pose, POSES.six, smooth((t - land - 0.1) / 0.35)) });
  },

  wide(plan) {
    const more = plan.b.runs - 1;
    if (!more) {
      const { pass, end } = throughToKeeper(plan, [1.72, -1.1, 0.62], [1.5, -1.5]);
      plan.bat.push([pass - 0.12, 'leave'], [end + 0.8, 'leave'], [end + 1.3, 'slump']);
      plan.cues.push({ t: end, sound: 'gloves' });
      return signal(plan, end + 0.15, 'wide', { raise: 0.2 });
    }
    const end = pastEveryone(plan, 1.9);
    plan.bat.push([end - 0.2, 'leave'], [end + 0.5, 'leave'], [end + 1, 'slump']);
    return signal(plan, more < 4 ? completeRuns(plan, more, end + 0.15) : end + 0.6, 'wide', { raise: 0.2 });
  },
  byes(plan) {
    const n = plan.b.extras.byes;
    const end = pastEveryone(plan, 0.62);
    if (plan.b.play?.contact === 'left') plan.bat.push([end - 0.2, 'leave'], [end + 0.4, 'leave']);
    else plan.bat.push(...swing(end - 0.08, 'drive', 'drive'));
    return signal(plan, n < 4 ? completeRuns(plan, n, end + 0.2) : end + 0.7, 'bye', { raise: 0.2 });
  },
  'leg byes'(plan) {
    const c = padded(plan, false);
    const done = completeRuns(plan, plan.b.extras.legByes, c + 0.2);
    const T = plan.quick ? 0.5 : 0.7;
    const pick = Math.max(c + 0.5, done - T - 0.36);
    const d = aim(-52);
    const shot = roll([-0.28, 1.7, 0.4], d, 14, pick - c, { k: 2 });
    plan.flight.push([pick - c, shot.at]);
    gather(plan, shot.at(pick - c), d, c + 0.15, pick, T);
    follow(plan, c + 0.05, shot.at(pick - c), 0.88, 0.8);
    return signal(plan, done, 'legbye', { raise: 0.2 });
  },
};

/** Into the front pad. Unless it runs away, it drops at the batter's feet. */
function padded(plan, drops = true) {
  const c = bowlTo(plan, [-0.28, 1.7, 0.4]);
  plan.bat.push([c - 0.1, 'down', easeIn], [c, 'padded', linear], [c + 0.6, 'padded'], [c + 1.3, 'slump']);
  plan.cues.push({ t: c, sound: 'pad' });
  if (drops) plan.flight.push([0.3, arc([-0.28, 1.7, 0.4], [-0.02, 2.2, 0.05], 0.3)], [0.5, (t) => [-0.02 + 0.22 * easeOut(t / 0.5), 2.2 + 0.3 * easeOut(t / 0.5), 0.05]]);
  return c;
}
function appeal(plan, c) {
  const up = c + 0.14;
  plan.people.bowler = (t, usual) => ({ heading: Math.PI * (1 - 0.8 * smooth((t - up) / 0.35)), pose: mix(usual.pose, POSES.appeal, smooth((t - up) / 0.25)) });
  plan.people.keeper = (t, usual) => ({ pose: mix(usual.pose, POSES.appeal, smooth((t - up) / 0.25)) });
  plan.cues.push({ t: up, sound: 'appeal' });
}
function quiet(plan, reveal) {
  plan.reveal = reveal;
  plan.end = reveal + (plan.quick ? 0.35 : 0.7) + plan.tail * 0.7;
}
const phiOf = ([x, y]) => Math.atan2(x / ROPE.rx, (y - ROPE.cy) / ROPE.ry);
function boundary(plan, t, cheerFor, at) {
  plan.crowd = { t, for: cheerFor, at, side: 'bat' };
  plan.cues.push({ t, sound: 'cheer' });
  plan.reveal = t + 0.06;
  plan.end = plan.reveal + (plan.quick ? 0.5 : 1.3) + plan.tail * 0.7;
}
function caughtAt(plan, got) {
  plan.cues.push({ t: got, sound: 'gloves' });
  celebrate(plan, got + (plan.quick ? 0.15 : 0.35));
  plan.reveal = got + (plan.quick ? 0.15 : 0.3);
  plan.end = plan.reveal + (plan.quick ? 0.4 : 1.2) + plan.tail * 0.8;
}
/** Where someone's right hand is, for a ball they are holding. */
function handOf({ at, heading, pose }) {
  const [x, y, z] = pose.hr;
  const [s, c] = [Math.sin(heading), Math.cos(heading)];
  return [at[0] + x * c + y * s, at[1] - x * s + y * c + 0.01, z + 0.05];
}
