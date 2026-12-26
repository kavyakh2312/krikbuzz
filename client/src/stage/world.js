/**
 * The space everything on the stage lives in: metres, with the striker's stumps
 * at the origin. x is to the right (the off side), y is towards the bowler, z is up.
 * One perspective projection turns it into a 400 x 250 drawing.
 */
export const W = 400;
export const H = 250;
export const PITCH = 20.12;
export const CREASE = 1.22;
export const FAR_CREASE = PITCH - CREASE;
export const ROPE = { cy: 10, rx: 44, ry: 38 };

const FOCAL = 820;
const EYE = { y: -12, z: 2.7 };
export const HORIZON = 52;

export function project([x, y, z]) {
  const s = FOCAL / Math.max(1.5, y - EYE.y);
  return { x: W / 2 + x * s, y: HORIZON + (EYE.z - z) * s, s };
}

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => { const c = clamp(k); return c * c * (3 - 2 * c); };
export const easeOut = (k) => 1 - (1 - clamp(k)) ** 3;
export const easeIn = (k) => clamp(k) ** 2;
export const linear = (k) => clamp(k);
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

/** Blend two values of the same shape: numbers, points or whole poses. */
export function mix(a, b, k) {
  if (typeof a === 'number') return lerp(a, b, k);
  if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], k));
  return Object.fromEntries(Object.keys(a).map((key) => [key, mix(a[key], b[key] ?? a[key], k)]));
}

/** Keyframes: [[time, value, ease into this key], ...]. */
export function keyed(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i += 1) {
    const [end, value, ease = smooth] = keys[i];
    if (t < end) {
      const [begin, from] = keys[i - 1];
      return mix(from, value, ease((t - begin) / (end - begin)));
    }
  }
  return keys.at(-1)[1];
}

/** A throw or bounce from a to b in T seconds under gravity g. */
export function arc(a, b, T, g = 7) {
  const vz = (b[2] - a[2]) / T + (g * T) / 2;
  return (t) => [lerp(a[0], b[0], t / T), lerp(a[1], b[1], t / T), a[2] + vz * t - (g * t * t) / 2];
}

/** Join pieces [[duration, position(t)], ...] end to end, then rest at the end. */
export function chain(pieces) {
  return (t) => {
    let left = Math.max(0, t);
    for (const [T, at] of pieces) {
      if (left < T) return at(left);
      left -= T;
    }
    const [T, at] = pieces.at(-1);
    return at(T);
  };
}

/** Free flight of something small: gravity, a few lossy bounces, then rest. */
export function tumble(p, v, t, { g = 9.8, bounce = 0.36, grip = 0.55, floor = 0.02 } = {}) {
  let [x, y, z] = p;
  let [vx, vy, vz] = v;
  let left = t;
  for (let i = 0; i < 5; i += 1) {
    const land = (vz + Math.sqrt(vz * vz + 2 * g * Math.max(0, z - floor))) / g;
    if (left < land) return [x + vx * left, y + vy * left, z + vz * left - (g * left * left) / 2];
    x += vx * land;
    y += vy * land;
    z = floor;
    vz = (g * land - vz) * bounce;
    vx *= grip;
    vy *= grip;
    left -= land;
  }
  return [x, y, floor];
}

/** Metres from `p` to the boundary rope along the unit direction `d`. */
export function toRope(p, d) {
  const a = (d[0] / ROPE.rx) ** 2 + (d[1] / ROPE.ry) ** 2;
  const b = 2 * ((p[0] * d[0]) / ROPE.rx ** 2 + ((p[1] - ROPE.cy) * d[1]) / ROPE.ry ** 2);
  const c = (p[0] / ROPE.rx) ** 2 + ((p[1] - ROPE.cy) / ROPE.ry) ** 2 - 1;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
}

/** Stable pseudo-random number for scenery, so it is the same on every draw. */
export const noise = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
