import { clamp, project } from './world.js';

/*
 * People, drawn from a few joints. A pose gives hips, neck, head, hands and feet;
 * elbows and knees are solved from limb lengths, so limbs bend and never stretch.
 * Poses are local: x to the person's right, y forwards, z up.
 */
const BODY = { thigh: 0.45, shin: 0.47, upper: 0.3, fore: 0.29, shoulder: 0.19, hip: 0.095 };

export const POSES = {
  stand: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.25, 0.06, 0.8], hr: [0.25, 0.06, 0.8], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  ready: { hip: [0, -0.14, 0.74], neck: [0, 0.14, 1.16], head: [0, 0.22, 1.34], hl: [-0.2, 0.28, 0.66], hr: [0.2, 0.28, 0.66], fl: [-0.24, 0, 0], fr: [0.24, 0, 0], turn: 0 },
  crouch: { hip: [0, -0.16, 0.46], neck: [0, 0.1, 0.9], head: [0, 0.2, 1.07], hl: [-0.08, 0.46, 0.42], hr: [0.1, 0.46, 0.42], fl: [-0.25, 0.02, 0], fr: [0.25, 0.02, 0], turn: 0 },
  cheer: { hip: [0, 0, 0.93], neck: [0, -0.02, 1.44], head: [0, -0.02, 1.63], hl: [-0.36, 0.05, 1.92], hr: [0.36, 0.05, 1.92], fl: [-0.18, 0, 0], fr: [0.18, 0, 0], turn: 0 },
  appeal: { hip: [0, -0.1, 0.78], neck: [0, 0.02, 1.27], head: [0, 0.06, 1.46], hl: [-0.24, 0.26, 1.76], hr: [0.24, 0.26, 1.76], fl: [-0.26, 0.05, 0], fr: [0.26, -0.05, 0], turn: 0 },
  pickup: { hip: [0, -0.2, 0.62], neck: [0, 0.24, 0.86], head: [0, 0.4, 0.94], hl: [-0.05, 0.5, 0.12], hr: [0.08, 0.5, 0.12], fl: [-0.2, 0.2, 0], fr: [0.2, -0.2, 0], turn: 0 },
  throwBack: { hip: [0, -0.06, 0.88], neck: [0.02, -0.08, 1.38], head: [0, -0.02, 1.56], hl: [-0.3, 0.4, 1.45], hr: [0.42, -0.42, 1.62], fl: [-0.1, 0.36, 0], fr: [0.12, -0.3, 0], turn: -0.7 },
  throwEnd: { hip: [0, 0.12, 0.84], neck: [-0.02, 0.32, 1.26], head: [-0.02, 0.42, 1.42], hl: [-0.3, 0, 1], hr: [-0.05, 0.86, 1.1], fl: [-0.1, 0.4, 0], fr: [0.12, -0.36, 0.1], turn: 0.5 },
  dive: { hip: [0, -0.45, 0.32], neck: [0, 0.05, 0.42], head: [0, 0.24, 0.5], hl: [-0.06, 0.62, 0.3], hr: [0.08, 0.62, 0.3], fl: [-0.12, -1.28, 0.16], fr: [0.12, -1.22, 0.3], turn: 0 },
  high: { hip: [0, 0, 0.92], neck: [0, 0, 1.43], head: [0, -0.03, 1.61], hl: [-0.07, 0.22, 1.86], hr: [0.09, 0.22, 1.86], fl: [-0.18, 0, 0], fr: [0.18, 0, 0], turn: 0 },
  // Umpire signals
  behind: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.1, -0.16, 0.95], hr: [0.1, -0.16, 0.95], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  out: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.1, -0.16, 0.95], hr: [0.24, 0.12, 1.97], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  six: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.26, 0.05, 2], hr: [0.26, 0.05, 2], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  wide: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.77, 0.02, 1.43], hr: [0.77, 0.02, 1.43], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  noball: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.1, -0.16, 0.95], hr: [0.77, 0.02, 1.43], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  bye: { hip: [0, 0, 0.92], neck: [0, 0.02, 1.43], head: [0, 0.05, 1.62], hl: [-0.1, -0.16, 0.95], hr: [0.22, 0.06, 2.02], fl: [-0.12, 0, 0], fr: [0.12, 0, 0], turn: 0 },
  legbye: { hip: [0, 0, 0.92], neck: [0, 0.1, 1.38], head: [0, 0.17, 1.55], hl: [-0.24, 0.04, 0.88], hr: [0.16, 0.44, 0.96], fl: [-0.1, 0, 0], fr: [0.14, 0.28, 0.46], turn: 0 },
};

/** One frame of running. `phase` advances a full turn every two steps. */
export function running(phase, { lean = 1, bat = false } = {}) {
  const foot = (a, x) => [x, 0.44 * Math.cos(a), 0.34 * Math.max(0, -Math.sin(a))];
  const swing = Math.cos(phase);
  return {
    hip: [0, 0, 0.88 + 0.035 * Math.abs(Math.sin(phase))], neck: [0, 0.16 * lean, 1.37 + 0.03 * Math.abs(Math.sin(phase))], head: [0, 0.26 * lean, 1.54 + 0.03 * Math.abs(Math.sin(phase))],
    hl: [-0.24, 0.12 - 0.34 * swing, 1.04 + 0.12 * Math.abs(swing)], hr: [0.24, 0.12 + 0.34 * swing * (bat ? 0.5 : 1), 1.04 + 0.12 * Math.abs(swing)],
    fl: foot(phase, -0.08), fr: foot(phase + Math.PI, 0.08), turn: 0.22 * swing,
  };
}

const BATTING = { turn: -1.35 };
/** The striker, a right-hander seen from behind the stumps: his chest faces the off side. */
export const BAT = {
  stance: { ...BATTING, hip: [-0.12, 0.02, 0.84], neck: [0.1, 0.06, 1.3], head: [0.17, 0.12, 1.48], fl: [0.02, 0.3, 0], fr: [0, -0.2, 0], grip: [0.27, 0.02, 0.83], dir: [0.1, -0.3, -0.95] },
  tap: { ...BATTING, hip: [-0.12, 0.02, 0.845], neck: [0.1, 0.06, 1.305], head: [0.17, 0.12, 1.485], fl: [0.02, 0.3, 0], fr: [0, -0.2, 0], grip: [0.26, -0.02, 0.9], dir: [0.06, -0.55, -0.83] },
  lift: { ...BATTING, hip: [-0.1, -0.02, 0.85], neck: [0.1, 0.04, 1.32], head: [0.18, 0.12, 1.49], fl: [0.06, 0.42, 0.05], fr: [0, -0.2, 0], grip: [0.16, -0.22, 1.1], dir: [-0.06, -0.42, 0.9] },
  down: { ...BATTING, hip: [-0.02, 0.2, 0.81], neck: [0.17, 0.3, 1.27], head: [0.26, 0.38, 1.43], fl: [0.14, 0.78, 0], fr: [0, -0.2, 0], grip: [0.3, 0.2, 0.98], dir: [0.02, -0.92, -0.3] },
  drive: { ...BATTING, hip: [0.02, 0.34, 0.79], neck: [0.2, 0.46, 1.24], head: [0.3, 0.54, 1.4], fl: [0.16, 0.84, 0], fr: [0, -0.18, 0.02], grip: [0.4, 0.54, 0.93], dir: [0.06, 0.1, -0.99] },
  driveEnd: { turn: -0.9, hip: [0.02, 0.42, 0.84], neck: [0.12, 0.54, 1.32], head: [0.22, 0.62, 1.49], fl: [0.16, 0.84, 0], fr: [0, -0.02, 0.08], grip: [0.14, 0.86, 1.52], dir: [-0.42, -0.3, 0.86] },
  loft: { turn: -1.1, hip: [0, 0.26, 0.8], neck: [0.06, 0.28, 1.28], head: [0.2, 0.36, 1.44], fl: [0.1, 0.72, 0], fr: [0, -0.18, 0], grip: [0.38, 0.46, 0.98], dir: [0.28, 0.42, -0.86] },
  loftEnd: { turn: -0.25, hip: [0, 0.3, 0.86], neck: [-0.04, 0.26, 1.37], head: [0.02, 0.34, 1.55], fl: [0.1, 0.72, 0], fr: [0.02, 0, 0.06], grip: [-0.12, 0.42, 1.66], dir: [-0.86, -0.42, 0.28] },
  block: { ...BATTING, hip: [0.02, 0.36, 0.76], neck: [0.24, 0.52, 1.2], head: [0.34, 0.62, 1.35], fl: [0.16, 0.86, 0], fr: [0, -0.18, 0.02], grip: [0.42, 0.72, 0.92], dir: [0, -0.3, -0.95] },
  leave: { ...BATTING, hip: [-0.1, 0.12, 0.83], neck: [0.02, 0.18, 1.31], head: [0.12, 0.26, 1.48], fl: [0.06, 0.56, 0], fr: [0, -0.2, 0], grip: [0.02, 0.1, 1.36], dir: [-0.1, -0.5, 0.86] },
  padded: { ...BATTING, hip: [0, 0.3, 0.76], neck: [0.14, 0.38, 1.22], head: [0.24, 0.46, 1.38], fl: [0.26, 0.78, 0], fr: [0, -0.2, 0], grip: [0.32, 0.36, 0.86], dir: [-0.3, -0.4, -0.86] },
  slump: { turn: -1.1, hip: [-0.02, 0.1, 0.9], neck: [0.05, 0.12, 1.38], head: [0.13, 0.12, 1.53], fl: [0.08, 0.42, 0], fr: [0, -0.16, 0], grip: [0.24, 0.12, 0.86], dir: [0.12, -0.2, -0.97] },
  // Rocks back too far and the bat comes round into the stumps.
  overbalance: { turn: -1.6, hip: [0.02, -0.3, 0.76], neck: [0.12, -0.24, 1.24], head: [0.2, -0.16, 1.4], fl: [0.06, 0.22, 0.1], fr: [0.06, -0.52, 0], grip: [0.3, -0.42, 0.98], dir: [0.5, -0.66, -0.56] },
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export function blend(a, b, k) {
  const [p, q] = [rgb(a), rgb(b)];
  return `#${p.map((v, i) => Math.round(v + (q[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}
const NIGHT = '#0c1522';
const tone = (hex) => ({ base: hex, dark: blend(hex, NIGHT, 0.42), light: blend(hex, '#ffffff', 0.2) });
const SKIN = tone('#a8734d');
const PAD = tone('#e6ebf0');
const SHOE = tone('#f4f7fa');

export function kit(team) {
  return { shirt: tone(team), legs: tone(blend(team, NIGHT, 0.4)), helmet: tone(blend(team, NIGHT, 0.24)), glove: PAD };
}
export const UMPIRE = { shirt: tone('#d9dee4'), legs: tone('#27364a'), helmet: tone('#f0f2f4'), glove: SKIN };

/** Middle joint of a two-bone limb, bent towards `pole`. */
function joint(a, b, la, lb, pole) {
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const d = Math.hypot(...v) || 1e-6;
  const u = v.map((c) => c / d);
  const along = d >= la + lb ? (d * la) / (la + lb) : clamp((la * la - lb * lb + d * d) / (2 * d), 0, la);
  const out = d >= la + lb ? 0 : Math.sqrt(Math.max(0, la * la - along * along));
  const dot = pole[0] * u[0] + pole[1] * u[1] + pole[2] * u[2];
  const n = pole.map((c, i) => c - dot * u[i]);
  const len = Math.hypot(...n) || 1;
  return a.map((c, i) => c + u[i] * along + (n[i] / len) * out);
}

export function capsule(ctx, a, b, ra, rb) {
  const t = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.beginPath();
  ctx.arc(a.x, a.y, ra, t + Math.PI / 2, t - Math.PI / 2);
  ctx.arc(b.x, b.y, rb, t - Math.PI / 2, t + Math.PI / 2);
  ctx.closePath();
}

/** Light comes from the right, so round forms darken to the left. */
function form(ctx, tones, x, r, fine) {
  if (!fine) return tones.base;
  const g = ctx.createLinearGradient(x - r, 0, x + r, 0);
  g.addColorStop(0, tones.dark);
  g.addColorStop(0.55, tones.base);
  g.addColorStop(1, tones.light);
  return g;
}

/**
 * Draw one person. `at` is [x, y] on the ground, `heading` 0 faces away from us
 * and PI faces us. `role` decides pads, helmet and gloves.
 */
export function drawFigure(ctx, { at, z = 0, heading = 0, pose, colours, role, finger, carry }) {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  const place = ([x, y, h]) => { const w = [at[0] + x * cos + y * sin, at[1] - x * sin + y * cos, z + h]; return { ...project(w), d: w[1] }; };
  const { s } = project([at[0], at[1], 0]);
  const fine = s > 34;
  const padded = role === 'batter' || role === 'keeper';

  const chest = [-Math.sin(pose.turn), Math.cos(pose.turn), 0];
  const right = [Math.cos(pose.turn), Math.sin(pose.turn), 0];
  const side = (p, k, drop = 0) => [p[0] + right[0] * k, p[1] + right[1] * k, p[2] - drop];
  // A striker holds the bat in both hands; a runner carries it in one (`carry` is its direction).
  const aim = pose.dir ?? carry;
  const dir = aim && (() => { const l = Math.hypot(...aim); return aim.map((v) => v / l); })();
  const grip = pose.grip ?? pose.hr;
  const alongBat = (k) => grip.map((v, i) => v + dir[i] * k);
  const hands = pose.grip ? { l: alongBat(0.04), r: alongBat(0.16) } : { l: pose.hl, r: pose.hr };

  const parts = [];
  const limb = (a, b, ra, rb, tones, bias = 0) => {
    const [p, q] = [place(a), place(b)];
    parts.push({ d: (p.d + q.d) / 2 + bias, draw() { capsule(ctx, p, q, ra * s, rb * s); ctx.fillStyle = form(ctx, tones, (p.x + q.x) / 2, Math.max(ra, rb) * s, fine); ctx.fill(); } });
    return [p, q];
  };

  for (const [foot, k] of [[pose.fl, -1], [pose.fr, 1]]) {
    const hip = side(pose.hip, k * BODY.hip);
    const ankle = [foot[0], foot[1], foot[2] + 0.07];
    const knee = joint(hip, ankle, BODY.thigh, BODY.shin, [chest[0] * 0.9 + k * right[0] * 0.15, chest[1] * 0.9 + k * right[1] * 0.15, 0.1]);
    limb(hip, knee, 0.095, 0.07, colours.legs);
    limb(knee, ankle, 0.066, 0.045, colours.legs);
    limb(ankle, [foot[0] + chest[0] * 0.13, foot[1] + chest[1] * 0.13, foot[2] + 0.035], 0.046, 0.04, SHOE);
    if (padded) {
      const top = knee.map((v, i) => v + (hip[i] - v) * 0.24 + chest[i] * 0.03);
      const mid = knee.map((v, i) => v + chest[i] * 0.035);
      const low = ankle.map((v, i) => v + chest[i] * 0.03);
      const [a] = limb(top, mid, 0.075, 0.092, PAD, -0.02);
      const [b, c] = limb(mid, low, 0.092, 0.066, PAD, -0.03);
      if (fine) {
        parts.push({ d: (b.d + c.d) / 2 - 0.05, draw() {
          ctx.strokeStyle = 'rgb(70 88 110 / .4)';
          ctx.lineWidth = 0.013 * s;
          ctx.beginPath();
          for (const u of [0, 0.34, 0.68]) {
            const [x, y] = [b.x + (c.x - b.x) * u, b.y + (c.y - b.y) * u];
            ctx.moveTo(x - 0.078 * s, y - 0.008 * s);
            ctx.quadraticCurveTo(x, y + 0.022 * s, x + 0.078 * s, y - 0.008 * s);
          }
          ctx.moveTo((a.x + b.x) / 2 - 0.07 * s, (a.y + b.y) / 2);
          ctx.lineTo((a.x + b.x) / 2 + 0.07 * s, (a.y + b.y) / 2);
          ctx.stroke();
        } });
      }
    }
  }

  // Torso: shoulders tapering to the waist, with a yoke across the shoulders.
  const [sl, sr] = [side(pose.neck, -BODY.shoulder, 0.075), side(pose.neck, BODY.shoulder, 0.075)];
  const [n, h, a, b] = [place([pose.neck[0], pose.neck[1], pose.neck[2] - 0.12]), place([pose.hip[0], pose.hip[1], pose.hip[2] + 0.05]), place(sl), place(sr)];
  parts.push({ d: (n.d + h.d) / 2, draw() {
    ctx.fillStyle = form(ctx, colours.shirt, (n.x + h.x) / 2, 0.24 * s, fine);
    capsule(ctx, n, h, 0.165 * s, 0.125 * s);
    ctx.fill();
    capsule(ctx, a, b, 0.078 * s, 0.078 * s);
    ctx.fill();
    if (fine) { // waistband
      ctx.strokeStyle = colours.legs.dark;
      ctx.lineWidth = 0.028 * s;
      ctx.beginPath();
      ctx.moveTo(h.x - 0.12 * s, h.y + 0.03 * s);
      ctx.quadraticCurveTo(h.x, h.y + 0.06 * s, h.x + 0.12 * s, h.y + 0.03 * s);
      ctx.stroke();
    }
  } });

  for (const [shoulder, hand, k] of [[sl, hands.l, -1], [sr, hands.r, 1]]) {
    const elbow = joint(shoulder, hand, BODY.upper, BODY.fore, [k * right[0] * 0.4 - chest[0] * 0.6, k * right[1] * 0.4 - chest[1] * 0.6, -0.5]);
    limb(shoulder, elbow, 0.066, 0.052, colours.shirt);
    limb(elbow, hand, 0.044, 0.034, SKIN);
    const g = role === 'keeper' ? 0.085 : role === 'batter' ? 0.064 : 0.042;
    limb(hand, hand.map((v, i) => v + (hand[i] - elbow[i]) * 0.12), g, g * 0.9, padded ? colours.glove : SKIN, -0.03);
    if (finger && k === 1) limb(hand, [hand[0], hand[1], hand[2] + 0.19], 0.022, 0.017, SKIN, -0.04);
  }

  if (dir) {
    const [g0, g1, toe] = [place(alongBat(0)), place(alongBat(0.3)), place(alongBat(0.86))];
    parts.push({ d: (g1.d + toe.d) / 2 - 0.04, draw() { drawBat(ctx, g0, g1, toe, s, fine); } });
  }

  // Head: a helmet with a peak and grille for batters, a cap for the rest.
  const [neck, head] = [place(pose.neck), place(pose.head)];
  const look = role === 'batter' ? [0.62, 0.78] : [chest[0], chest[1]];
  const face = place([pose.head[0] + look[0] * 0.13, pose.head[1] + look[1] * 0.13, pose.head[2] - 0.03]);
  parts.push({ d: head.d - 0.02, draw() {
    const r = 0.106 * s;
    const facing = face.d < head.d - 0.02;
    ctx.fillStyle = SKIN.dark;
    capsule(ctx, neck, head, 0.055 * s, 0.05 * s);
    ctx.fill();
    ctx.fillStyle = form(ctx, SKIN, head.x, r, fine);
    ctx.beginPath();
    ctx.ellipse(head.x + (face.x - head.x) * 0.35, head.y + 0.025 * s, r * 0.86, r * 1.05, 0, 0, 7);
    ctx.fill();
    const lid = role === 'batter' || role === 'keeper' ? 1.16 : 1.06;
    ctx.fillStyle = form(ctx, colours.helmet, head.x, r * lid, fine);
    ctx.beginPath();
    if (facing) ctx.ellipse(head.x, head.y - 0.012 * s, r * lid, r * lid, 0, Math.PI, 0);
    else if (role === 'batter') {
      const w = r * lid;
      ctx.ellipse(head.x, head.y, w, w * 1.04, 0, Math.PI * 0.98, Math.PI * 1.98);
      ctx.quadraticCurveTo(head.x + w * 0.52, head.y + w * 0.1, head.x + w * 0.36, head.y + w * 0.92);
      ctx.quadraticCurveTo(head.x - w * 0.3, head.y + w * 1.12, head.x - w * 0.74, head.y + w * 0.74);
    } else ctx.ellipse(head.x, head.y, r * lid, r * (lid + 0.04), 0, Math.PI * 0.8, Math.PI * 0.2);
    ctx.closePath();
    ctx.fill();
    // The peak points where they are looking.
    const dx = clamp((face.x - head.x) / (0.13 * s), -1, 1);
    if (role === 'umpire') {
      ctx.beginPath();
      ctx.ellipse(head.x, head.y - 0.012 * s, r * 1.7, r * 0.34, 0, 0, 7);
      ctx.fill();
    } else if (facing || Math.abs(dx) > 0.3) {
      ctx.fillStyle = colours.helmet.dark;
      ctx.beginPath();
      ctx.ellipse(head.x + dx * r * 0.95, head.y - 0.012 * s + (facing ? 0.02 * s : 0), r * (facing ? 0.95 : 0.55), r * 0.2, dx * 0.12, 0, 7);
      ctx.fill();
    }
    if (role === 'batter' && fine) {
      ctx.strokeStyle = 'rgb(214 224 234 / .75)';
      ctx.lineWidth = 0.012 * s;
      ctx.beginPath();
      for (const u of [0.3, 0.58, 0.86]) {
        ctx.moveTo(head.x + r * 0.5, head.y + r * u);
        ctx.lineTo(head.x + r * (1.18 - u * 0.1), head.y + r * u * 0.96);
      }
      ctx.moveTo(head.x + r * 1.16, head.y + r * 0.1);
      ctx.lineTo(head.x + r * 1.06, head.y + r * 0.95);
      ctx.stroke();
    }
  } });

  parts.sort((p, q) => q.d - p.d).forEach((p) => p.draw());
}

function drawBat(ctx, grip, shoulder, toe, s, fine) {
  const angle = Math.atan2(toe.y - shoulder.y, toe.x - shoulder.x);
  const long = Math.hypot(toe.x - shoulder.x, toe.y - shoulder.y);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#1d2a3c';
  ctx.lineWidth = 0.042 * s;
  ctx.beginPath();
  ctx.moveTo(grip.x, grip.y);
  ctx.lineTo(shoulder.x, shoulder.y);
  ctx.stroke();
  ctx.save();
  ctx.translate(shoulder.x, shoulder.y);
  ctx.rotate(angle);
  const w = 0.062 * s;
  // Shoulders, a slight swell towards the sweet spot, and a rounded toe.
  const blade = () => {
    ctx.beginPath();
    ctx.moveTo(-0.03 * s, -w * 0.4);
    ctx.quadraticCurveTo(0.03 * s, -w, 0.09 * s, -w);
    ctx.lineTo(Math.max(0.1 * s, long - w * 0.7), -w * 1.06);
    ctx.quadraticCurveTo(long, -w, long, 0);
    ctx.quadraticCurveTo(long, w, Math.max(0.1 * s, long - w * 0.7), w * 1.06);
    ctx.lineTo(0.09 * s, w);
    ctx.quadraticCurveTo(0.03 * s, w, -0.03 * s, w * 0.4);
    ctx.closePath();
  };
  blade();
  const g = ctx.createLinearGradient(0, -w, 0, w);
  g.addColorStop(0, '#f0dcb4');
  g.addColorStop(0.5, '#dfc394');
  g.addColorStop(1, '#a98956');
  ctx.fillStyle = g;
  ctx.fill();
  if (fine && long > 0.2 * s) {
    ctx.strokeStyle = 'rgb(120 88 44 / .45)'; // the spine
    ctx.lineWidth = 0.012 * s;
    ctx.beginPath();
    ctx.moveTo(0.06 * s, 0);
    ctx.lineTo(long * 0.82, 0);
    ctx.stroke();
  }
  ctx.restore();
}
