import { blend, capsule, drawFigure } from './figure.js';
import { clamp, CREASE, H, HORIZON, noise, PITCH, project, ROPE, tumble, W } from './world.js';

const TAU = Math.PI * 2;
const BALL = '#e0352f';
const LED = '#ff5a4d';

/**
 * The same ground in two lights, to go with the page: floodlit at night, sunlit by
 * day. Only colours and shadows differ. Every scene, movement and timing is shared.
 */
export const LIGHTS = {
  dark: {
    sky: ['#0a111d', '#1b3047'], lamps: true, pylon: '#2c4058',
    stand: '#101c2c', roof: '#24364c', tier: '#2b3f57', veil: 'rgb(12 21 34 / .3)',
    fans: (team) => ['#5d7189', '#74879d', '#8a6d5a', '#a28468', '#4c6480', '#92a3b5', blend(team, '#5d7189', 0.45), blend(team, '#24364c', 0.25)],
    faces: ['#b08a6c', '#7d5b45'], dim: 0.6, neutral: '#c3ced9', cheerSkin: '#a8734d', cheerDim: 0.32,
    board: '#3d0e1a', lettering: 'rgb(163 179 199 / .42)',
    turf: ['#1a4a42', '#1f5a4a', '#1c4f45'], mown: 'rgb(180 235 190 / .055)',
    pool: ['rgb(214 244 214 / .13)', 'rgb(12 21 34 / 0)', 'rgb(12 21 34 / .55)'], ring: 'rgb(244 247 250 / .4)',
    straw: ['#93885f', '#b3a476', '#c2b185'],
    shade: '6 18 22', cast: 0.13, casts: [[-0.6, 0.66, 0.1, -0.05], [0.6, 0.66, 0.1, 0.05]], // several lamps, several shadows
    trail: '255 236 226', tracer: '255 244 236', glint: 'rgb(255 240 232 / .6)', crossing: '255 214 120',
    edge: ['rgb(12 21 34 / .4)', 'rgb(12 21 34 / 0)', 'rgb(12 21 34 / .28)'],
  },
  light: {
    sky: ['#79b0da', '#d5e7f1'], lamps: false, pylon: '#8fa1af',
    stand: '#a9b8c3', roof: '#dfe7ec', tier: '#e9eff2', veil: 'rgb(226 236 242 / .34)',
    fans: (team) => ['#5a7391', '#f4f7f9', '#c2694f', '#e2b45c', '#3f6a94', '#ffffff', blend(team, '#ffffff', 0.12), team],
    faces: ['#a87f5f', '#7d5b45'], dim: 0.36, neutral: '#ffffff', cheerSkin: '#a8734d', cheerDim: 0.02,
    board: '#741426', lettering: 'rgb(255 255 255 / .62)',
    turf: ['#5d9a55', '#6aa85e', '#5b9853'], mown: 'rgb(255 255 214 / .11)',
    pool: ['rgb(255 252 214 / .2)', 'rgb(255 255 255 / 0)', 'rgb(20 60 34 / .2)'], ring: 'rgb(255 255 255 / .7)',
    straw: ['#b9a672', '#cbb884', '#d6c493'],
    shade: '18 48 24', cast: 0.27, casts: [[-0.66, 0.74, 0.13, -0.04]], // one sun, one shadow
    trail: '140 22 22', tracer: '150 26 26', glint: 'rgb(96 10 12 / .55)', crossing: '255 196 60',
    edge: ['rgb(240 247 251 / .42)', 'rgb(240 247 251 / 0)', 'rgb(16 48 28 / .1)'],
  },
};
let light = LIGHTS.dark; // set at the start of every paint; painting never waits, so it can't change halfway
// The ground picture is wider and taller than the view, because the camera moves over it.
const GROUND = { x: -420, y: -190, w: 1240, h: 450, scale: 2.2 };

const ring = (phi, out = 0, z = 0) => [(ROPE.rx + out) * Math.sin(phi), ROPE.cy + (ROPE.ry + out) * Math.cos(phi), z];
const ARC = 1.25;

function curve(ctx, out, z, from = -ARC, to = ARC) {
  for (let i = 0; i <= 60; i += 1) {
    const p = project(ring(from + ((to - from) * i) / 60, out, z));
    ctx.lineTo(p.x, p.y);
  }
}
function band(ctx, a, b) {
  ctx.beginPath();
  curve(ctx, ...a);
  curve(ctx, ...b, ARC, -ARC);
  ctx.closePath();
}
function quad(ctx, ...points) {
  ctx.beginPath();
  points.map(project).forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.closePath();
}

const TIERS = [{ rows: 12, out: 5.5, z: 1.7 }, { rows: 14, out: 15.5, z: 9 }];
const seat = (tier, row, phi) => ring(phi, TIERS[tier].out + row * 0.72, TIERS[tier].z + row * 0.47);

/** Everything that never moves, painted once. */
export function paintGround(team, lit = LIGHTS.dark) {
  light = lit;
  const canvas = document.createElement('canvas');
  canvas.width = GROUND.w * GROUND.scale;
  canvas.height = GROUND.h * GROUND.scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(GROUND.scale, GROUND.scale);
  ctx.translate(-GROUND.x, -GROUND.y);

  const sky = ctx.createLinearGradient(0, GROUND.y, 0, HORIZON);
  sky.addColorStop(0, light.sky[0]);
  sky.addColorStop(1, light.sky[1]);
  ctx.fillStyle = sky;
  ctx.fillRect(GROUND.x, GROUND.y, GROUND.w, GROUND.h);

  for (const phi of [-0.62, 0.62]) { // floodlights
    const [base, top] = [project(ring(phi, 28, 0)), project(ring(phi, 28, 27))];
    if (light.lamps) {
      const glow = ctx.createRadialGradient(top.x, top.y, 2, top.x, top.y, 95);
      glow.addColorStop(0, 'rgb(226 240 255 / .5)');
      glow.addColorStop(0.25, 'rgb(190 215 245 / .14)');
      glow.addColorStop(1, 'rgb(190 215 245 / 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(top.x - 100, top.y - 100, 200, 200);
    }
    ctx.strokeStyle = light.pylon;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    for (let i = 0; i < 12; i += 1) {
      ctx.fillStyle = '#f3f8ff';
      ctx.beginPath();
      ctx.roundRect(top.x - 14 + (i % 4) * 7.2, top.y - 9 + Math.floor(i / 4) * 6, 5.8, 4.4, 1.2);
      ctx.fill();
    }
  }

  // Stand: two tiers, back wall and roof edge.
  ctx.fillStyle = light.stand;
  band(ctx, [5, 0], [26, 17.6]);
  ctx.fill();
  ctx.fillStyle = light.roof;
  band(ctx, [26, 17.2], [21, 17.8]);
  ctx.fill();
  const people = light.fans(team);
  TIERS.forEach(({ rows }, tier) => {
    for (let row = rows - 1; row >= 0; row -= 1) {
      const step = 0.0098;
      for (let i = -ARC / step; i < ARC / step; i += 1) {
        const n = noise(i * 13 + row * 331 + tier * 7919);
        if (n < 0.1) continue;
        const p = project(seat(tier, row, i * step + (n - 0.5) * step * 0.5));
        const dim = light.dim + 0.24 * noise(i + row * 17) - (tier ? 0 : 0.06);
        ctx.fillStyle = blend(people[Math.floor(n * 977) % people.length], light.stand, dim);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + 0.36 * p.s, 0.25 * p.s, 0.3 * p.s, 0, Math.PI, TAU);
        ctx.lineTo(p.x + 0.25 * p.s, p.y + 0.6 * p.s);
        ctx.lineTo(p.x - 0.25 * p.s, p.y + 0.6 * p.s);
        ctx.fill();
        ctx.fillStyle = blend(light.faces[noise(i * 3 + row) > 0.5 ? 0 : 1], light.stand, dim - 0.04);
        ctx.beginPath();
        ctx.arc(p.x, p.y - 0.06 * p.s, 0.125 * p.s, 0, TAU);
        ctx.fill();
      }
    }
  });
  ctx.fillStyle = light.tier; // front of the upper tier
  band(ctx, [14.6, 7.3], [14.6, 8.7]);
  ctx.fill();

  ctx.fillStyle = light.veil; // keep the stand behind the play
  band(ctx, [4.5, 0], [22, 18]);
  ctx.fill();

  // Boards
  ctx.fillStyle = light.board;
  band(ctx, [3.4, 0], [3.4, 1.15]);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = -7; i <= 7; i += 1) {
    const p = project(ring(i * 0.17 + 0.085, 3.4, 0.56));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-i * 0.004);
    ctx.font = `700 ${0.82 * p.s}px 'Sofia Sans Extra Condensed Variable', sans-serif`;
    ctx.fillStyle = light.lettering;
    ctx.fillText('Krikbuzz Live', 0, 0);
    ctx.restore();
  }

  // Outfield: lit in the middle, mown in bands across the pitch.
  ctx.save();
  ctx.beginPath();
  curve(ctx, 3.4, 0);
  ctx.lineTo(GROUND.x + GROUND.w, GROUND.y + GROUND.h);
  ctx.lineTo(GROUND.x, GROUND.y + GROUND.h);
  ctx.closePath();
  ctx.clip();
  const turf = ctx.createLinearGradient(0, 84, 0, 250);
  [0, 0.35, 1].forEach((at, i) => turf.addColorStop(at, light.turf[i]));
  ctx.fillStyle = turf;
  ctx.fillRect(GROUND.x, 60, GROUND.w, 220);
  for (let y = -8; y < 52; y += 8) {
    ctx.fillStyle = light.mown;
    quad(ctx, [-90, y, 0], [90, y, 0], [90, y + 4, 0], [-90, y + 4, 0]);
    ctx.fill();
  }
  const pool = ctx.createRadialGradient(200, 150, 20, 200, 150, 420);
  [0, 0.5, 1].forEach((at, i) => pool.addColorStop(at, light.pool[i]));
  ctx.fillStyle = pool;
  ctx.fillRect(GROUND.x, 60, GROUND.w, 220);

  ctx.fillStyle = light.ring; // inner ring
  for (let i = -26; i <= 26; i += 1) {
    const a = i * 0.085;
    const p = project([25 * Math.sin(a), 9 + 24 * Math.cos(a), 0]);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 0.16 * p.s, 0.07 * p.s, 0, 0, TAU);
    ctx.fill();
  }

  // Pitch
  const straw = ctx.createLinearGradient(0, project([0, 23, 0]).y, 0, 262);
  [0, 0.5, 1].forEach((at, i) => straw.addColorStop(at, light.straw[i]));
  ctx.fillStyle = straw;
  quad(ctx, [-1.42, -3, 0], [1.42, -3, 0], [1.42, 23, 0], [-1.42, 23, 0]);
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 320; i += 1) { // wear, heaviest on a length and at the creases
    const y = [6.5, 14, 1, 19][i % 4] + (noise(i) + noise(i + 900) - 1) * 4.5;
    const p = project([(noise(i + 50) - 0.5) * 2.7, y, 0]);
    ctx.fillStyle = noise(i + 7) > 0.45 ? 'rgb(94 76 44 / .055)' : 'rgb(236 224 188 / .06)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, (0.1 + 0.3 * noise(i + 3)) * p.s, 0.05 * p.s, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = 'rgb(250 251 248 / .92)';
  const line = (x0, y0, x1, y1, w = 0.05) => {
    if (Math.abs(x1 - x0) > Math.abs(y1 - y0)) quad(ctx, [x0, y0 - w, 0], [x1, y0 - w, 0], [x1, y0 + w, 0], [x0, y0 + w, 0]);
    else quad(ctx, [x0 - w / 2, y0, 0], [x0 + w / 2, y0, 0], [x0 + w / 2, y1, 0], [x0 - w / 2, y1, 0]);
    ctx.fill();
  };
  for (const [stumps, crease, back] of [[0, CREASE, -1.6], [PITCH, PITCH - CREASE, PITCH + 1.6]]) {
    line(-1.32, stumps, 1.32, stumps);
    line(-1.83, crease, 1.83, crease);
    line(-1.32, back, -1.32, crease);
    line(1.32, back, 1.32, crease);
  }

  ctx.strokeStyle = '#e9eef3'; // the rope
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  curve(ctx, 0, 0.08);
  ctx.stroke();
  ctx.strokeStyle = 'rgb(8 20 24 / .4)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  curve(ctx, -0.5, 0);
  ctx.stroke();
  ctx.restore();
  return canvas;
}

function shadow(ctx, x, y, w, alpha) {
  const p = project([x, y, 0]);
  ctx.fillStyle = `rgb(${light.shade} / ${alpha})`;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, w * p.s, w * 0.3 * p.s, 0, 0, TAU);
  ctx.fill();
}

/** Where they stand, and the shadows the light throws: two faint ones from floodlights, one from the sun. */
function footing(ctx, x, y) {
  shadow(ctx, x, y, 0.36, 0.34);
  const p = project([x, y, 0]);
  ctx.fillStyle = `rgb(${light.shade} / ${light.cast})`;
  for (const [side, long, thick, turn] of light.casts) {
    ctx.beginPath();
    ctx.ellipse(p.x + side * p.s, p.y + 0.02 * p.s, long * p.s, thick * p.s, turn, 0, TAU);
    ctx.fill();
  }
}

export const STUMP = { gap: 0.138, h: 0.853, r: 0.03 }; // a fifth over life size, to read on a phone

/** A stump leans on a stiff spring: a hard knock, a shiver, then it settles leaning. */
function lean(power, t) {
  return power * (1 - Math.exp(-9 * t) * Math.cos(17 * t));
}
const POWER = [[-0.05, 0.13], [0.04, 0.3], [0.12, 0.2]]; // [sideways, towards us] per stump
const BAILS = [{ v: [-0.62, -1.5, 3.4], spin: -5, yaw: 1.4 }, { v: [0.95, -0.9, 4.2], spin: 8, yaw: -1.1 }];

/** `broken` is null, or { t, force } with t in physical seconds since the wicket broke. */
export function drawStumps(ctx, y, broken) {
  const { gap, h, r } = STUMP;
  const { s } = project([0, y, 0]);
  const t = broken?.t ?? 0;
  const force = broken?.force ?? 0;
  const lit = broken ? 0.35 + 0.65 * Math.abs(Math.cos(t * 4.2)) ** 0.7 * Math.exp(-t * 0.12) : 0;
  shadow(ctx, 0, y, 0.26, 0.3);

  const poles = [-1, 0, 1].map((i, n) => {
    const [side, toward] = POWER[n].map((p) => (broken ? lean(p * force, t) : 0));
    const top = [i * gap + Math.sin(side) * h, y - Math.sin(toward) * h, h * Math.cos(side) * Math.cos(toward)];
    return { base: project([i * gap, y, 0]), top: project(top) };
  });
  if (lit > 0) {
    const c = project([0, y, h * 0.62]);
    const glow = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 0.85 * s);
    glow.addColorStop(0, `rgb(255 72 58 / ${0.26 * lit})`);
    glow.addColorStop(1, 'rgb(255 72 58 / 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(c.x - s, c.y - s, 2 * s, 2 * s);
  }
  for (const { base, top } of poles) {
    const g = ctx.createLinearGradient(base.x - r * s, 0, base.x + r * s, 0);
    g.addColorStop(0, '#a89a7c');
    g.addColorStop(0.45, '#f3e9cf');
    g.addColorStop(1, '#fffaf0');
    ctx.fillStyle = s > 30 ? g : '#efe5cc';
    capsule(ctx, base, top, r * s, r * 0.92 * s);
    ctx.fill();
    if (lit > 0) {
      const mid = { x: base.x + (top.x - base.x) * 0.5, y: base.y + (top.y - base.y) * 0.5 };
      ctx.globalAlpha = lit * 0.95;
      ctx.fillStyle = LED;
      capsule(ctx, mid, top, r * 0.95 * s, r * 0.92 * s);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  BAILS.forEach(({ v, spin, yaw }, i) => {
    let p = [(i - 0.5) * gap, y, h + r * 0.7];
    let turn = 0;
    let across = 1;
    if (broken) {
      p = tumble(p, v.map((c) => c * (0.55 + 0.45 * force)), t);
      const settle = 1 - Math.exp(-1.7 * t); // spins fast, and lies flat by the time it stops
      turn = spin * Math.PI * settle * 0.5 + (i ? 0.2 : -0.35) * settle;
      across = 0.45 + 0.55 * Math.abs(Math.cos(yaw * t * 2.6 * Math.exp(-0.6 * t)));
      shadow(ctx, p[0], p[1], 0.07, 0.28 * clamp(1 - p[2] / 2));
    }
    drawBail(ctx, p, turn, across, lit);
  });
}

function drawBail(ctx, at, turn, across, lit) {
  const p = project(at);
  const half = 0.066 * p.s * across;
  const [dx, dy] = [Math.cos(turn) * half, Math.sin(turn) * half];
  const [a, b] = [{ x: p.x - dx, y: p.y - dy }, { x: p.x + dx, y: p.y + dy }];
  if (lit) {
    const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 0.24 * p.s);
    glow.addColorStop(0, `rgb(255 80 64 / ${0.42 * lit})`);
    glow.addColorStop(1, 'rgb(255 80 64 / 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(p.x - 0.3 * p.s, p.y - 0.3 * p.s, 0.6 * p.s, 0.6 * p.s);
  }
  ctx.fillStyle = lit ? blend('#f6ecd2', LED, 0.25 + 0.7 * lit) : '#f6ecd2';
  capsule(ctx, a, b, 0.021 * p.s, 0.021 * p.s);
  ctx.fill();
  const [m, n] = [{ x: p.x - dx * 0.45, y: p.y - dy * 0.45 }, { x: p.x + dx * 0.45, y: p.y + dy * 0.45 }];
  capsule(ctx, m, n, 0.031 * p.s, 0.031 * p.s); // the turned barrel in the middle
  ctx.fill();
}

/** Drawn over life size, and never too small on screen to follow, however wide the shot. */
const ballRadius = (s, zoom) => Math.max(2.3 / Math.min(1, zoom), 0.074 * s);

function drawTrail(ctx, trail, zoom) {
  const pts = trail.map(project);
  for (let i = 1; i < pts.length; i += 1) {
    const k = 1 - i / pts.length;
    ctx.strokeStyle = `rgb(${light.trail} / ${0.5 * k * k})`;
    ctx.lineCap = 'round';
    ctx.lineWidth = ballRadius(pts[i].s, zoom) * 1.7 * k;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
}

function drawTracer(ctx, { points, fade }, zoom) {
  const pts = points.map(project);
  ctx.lineCap = 'round';
  for (let i = 1; i < pts.length; i += 1) {
    ctx.strokeStyle = `rgb(${light.tracer} / ${fade * (0.1 + 0.42 * (i / pts.length) ** 1.5)})`;
    ctx.lineWidth = 1.1 / zoom;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
}

/** The rope lights up where the ball went over it. */
function drawCrossing(ctx, { phi, t }) {
  const k = Math.min(1, t / 0.35);
  const spread = 0.03 + 0.2 * (1 - (1 - k) ** 3);
  const alpha = clamp(1.6 - t);
  for (const [width, a] of [[11, 0.16], [6, 0.3], [2.6, 1]]) {
    ctx.strokeStyle = `rgb(${light.crossing} / ${a * alpha})`;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    curve(ctx, 0, 0.08, phi - spread, phi + spread);
    ctx.stroke();
  }
}

function drawBall(ctx, { at, spin = 0, fade = 1 }, zoom) {
  const p = project(at);
  const r = ballRadius(p.s, zoom);
  ctx.globalAlpha = fade;
  const g = ctx.createRadialGradient(p.x + r * 0.35, p.y - r * 0.45, r * 0.1, p.x, p.y, r);
  g.addColorStop(0, '#ff9484');
  g.addColorStop(0.35, BALL);
  g.addColorStop(1, '#8c1417');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, TAU);
  ctx.fill();
  if (r < 3.4) { // a rim keeps it readable against a red kit or the crowd
    ctx.strokeStyle = light.glint;
    ctx.lineWidth = 0.5;
    ctx.stroke();
  } else { // seam
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(0.5);
    ctx.strokeStyle = 'rgb(255 238 226 / .85)';
    ctx.lineWidth = r * 0.13;
    ctx.setLineDash([r * 0.16, r * 0.12]);
    const open = Math.cos(spin);
    for (const off of [-0.09, 0.09]) {
      ctx.beginPath();
      ctx.ellipse(0, r * off, r * 0.93, r * 0.93 * Math.abs(open), 0, open > 0 ? 0 : Math.PI, open > 0 ? Math.PI : TAU);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

const FANS = 190;
const SHADES = 4;
let stand = {};

/** Where the cheering fans sit, worked out once per cheer and grouped by colour. */
function fansFor(at, colour) {
  const key = `${at} ${colour}`;
  if (stand.key === key && stand.light === light) return stand.groups;
  const groups = Array.from({ length: SHADES * 2 }, (_, g) => {
    const shade = light.cheerDim + 0.1 * (g % SHADES);
    return { shirt: blend(g < SHADES ? colour : light.neutral, light.stand, shade), skin: blend(light.cheerSkin, light.stand, shade), fans: [] };
  });
  for (let i = 0; i < FANS; i += 1) {
    const tier = i % 2;
    const phi = at === undefined ? (noise(i) - 0.5) * 1.7 : at + (noise(i) - 0.5) * 0.55;
    const { x, y, s } = project(seat(tier, Math.floor(noise(i + 40) * TIERS[tier].rows), phi));
    groups[Math.floor(noise(i + 60) * SHADES) + (i % 3 ? 0 : SHADES)].fans.push({ x, y, s, pace: 7 + 4 * noise(i + 5), beat: noise(i + 9) * TAU });
  }
  stand = { key, light, groups };
  return groups;
}

/** Supporters of the side that is happy get to their feet; everyone else is part of the picture. */
function drawCrowd(ctx, { level, at }, time, colour, sees) {
  ctx.globalAlpha = level;
  for (const { shirt, skin, fans } of fansFor(at, colour)) {
    const up = fans.filter(({ x, y, s }) => sees(x, y, s)).map((f) => ({ x: f.x, s: f.s, y: f.y - (0.1 + Math.max(0, Math.sin(time * f.pace + f.beat)) * level * 0.45) * f.s }));
    if (!up.length) continue;
    ctx.strokeStyle = skin;
    ctx.lineWidth = 0.1 * up[0].s;
    ctx.beginPath(); // arms up
    for (const { x, y, s } of up) {
      ctx.moveTo(x - 0.2 * s, y + 0.18 * s);
      ctx.lineTo(x - 0.27 * s, y - 0.34 * s);
      ctx.moveTo(x + 0.2 * s, y + 0.18 * s);
      ctx.lineTo(x + 0.27 * s, y - 0.34 * s);
    }
    ctx.stroke();
    ctx.fillStyle = shirt;
    ctx.beginPath();
    for (const { x, y, s } of up) {
      ctx.moveTo(x - 0.25 * s, y + 0.8 * s);
      ctx.lineTo(x - 0.25 * s, y + 0.3 * s);
      ctx.quadraticCurveTo(x, y - 0.12 * s, x + 0.25 * s, y + 0.3 * s);
      ctx.lineTo(x + 0.25 * s, y + 0.8 * s);
    }
    ctx.fill();
    ctx.fillStyle = skin;
    ctx.beginPath();
    for (const { x, y, s } of up) {
      ctx.moveTo(x + 0.125 * s, y - 0.06 * s);
      ctx.arc(x, y - 0.06 * s, 0.125 * s, 0, TAU);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Chips of turf or dust where the ball lands or the wicket breaks. */
function drawDust(ctx, { at, t, power = 1 }) {
  if (t < 0 || t > 0.55) return;
  const k = t / 0.55;
  for (let i = 0; i < 9; i += 1) {
    const a = noise(i + 3) * TAU;
    const v = (0.35 + 0.75 * noise(i + 11)) * power;
    const p = project([at[0] + Math.cos(a) * v * k * 0.7, at[1] + Math.sin(a) * v * k * 0.5, Math.max(0, at[2] + v * 1.9 * t - 4.9 * t * t)]);
    ctx.fillStyle = `rgb(238 224 190 / ${0.6 * (1 - k)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, (0.014 + 0.014 * noise(i)) * p.s, 0, TAU);
    ctx.fill();
  }
}

/** Draw one frame of a scene. `width` is the canvas width in device pixels. */
export function paintFrame(ctx, ground, frame, { width, colours, time, lit = LIGHTS.dark }) {
  light = lit;
  const scale = width / W;
  const { cam } = frame;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const k = scale * cam.zoom;
  ctx.setTransform(k, 0, 0, k, (W / 2) * scale - cam.x * k, (H / 2) * scale - cam.y * k);
  ctx.drawImage(ground, GROUND.x, GROUND.y, GROUND.w, GROUND.h);
  // Is something about `s` high at (x, y) inside the picture?
  const [halfW, halfH] = [W / 2 / cam.zoom, H / 2 / cam.zoom];
  const sees = (x, y, s) => Math.abs(x - cam.x) < halfW + s && Math.abs(y - cam.y) < halfH + s;
  if (frame.crowd?.level > 0.01) drawCrowd(ctx, frame.crowd, time, colours[frame.crowd.side], sees);

  if (frame.rope) drawCrossing(ctx, frame.rope);
  if (frame.tracer) drawTracer(ctx, frame.tracer, cam.zoom);
  const people = frame.people.filter((p) => { const { x, y, s } = project([p.at[0], p.at[1], 1]); return sees(x, y, 1.6 * s); });
  people.forEach((p) => footing(ctx, ...p.at));
  const ball = frame.ball;
  if (ball && !ball.held) shadow(ctx, ball.at[0], ball.at[1], 0.075, 0.4 * clamp(1 - ball.at[2] / 7, 0.15) * (ball.fade ?? 1));

  const layers = people.map((p) => ({ y: p.at[1], draw: () => drawFigure(ctx, p) }));
  layers.push({ y: PITCH, draw: () => drawStumps(ctx, PITCH, null) }, { y: 0, draw: () => drawStumps(ctx, 0, frame.broken) });
  if (ball) {
    layers.push({ y: ball.at[1], draw: () => {
      if (ball.trail) drawTrail(ctx, ball.trail, cam.zoom);
      drawBall(ctx, ball, cam.zoom);
    } });
  }
  layers.sort((a, b) => b.y - a.y).forEach((l) => l.draw());
  frame.dust?.forEach((d) => drawDust(ctx, d));

  // Settle the edges so the words on top stay readable.
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const v = ctx.createLinearGradient(0, 0, 0, H);
  v.addColorStop(0, light.edge[0]);
  v.addColorStop(0.3, light.edge[1]);
  v.addColorStop(0.78, light.edge[1]);
  v.addColorStop(1, light.edge[2]);
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
}
