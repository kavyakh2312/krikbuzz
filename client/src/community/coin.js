/*
 * How the coin moves. The server has already said which side it shows; this only
 * plays it. Everything is worked out here as a list of frames, so the browser can run
 * them off the main thread, and a test can check where the coin ends up.
 */
export const LASTS = 1900; // ms
/** When it leaves the hand and when it lands, as parts of the whole. */
export const FLIGHT = [0.09, 0.66];
const [UP, DOWN] = FLIGHT;
const BOUNCES = [[DOWN, 0.85, 0.13], [0.85, 0.95, 0.035]]; // from, to, how high
const TURNS = 5;
const RISE = 92; // % of the coin's own size

const arc = (t, from, to) => { const u = (t - from) / (to - from); return 4 * u * (1 - u); };

function heightAt(t) {
  if (t < UP) return -0.04 * Math.sin((t / UP) * Math.PI); // a small dip before the thumb
  if (t <= DOWN) return arc(t, UP, DOWN);
  const b = BOUNCES.find(([from, to]) => t > from && t <= to);
  return b ? arc(t, b[0], b[1]) * b[2] : 0;
}

function turnAt(t, end) {
  if (t <= UP) return 0;
  const lean = 16; // it touches down a little over, then rocks flat
  if (t <= DOWN) { const u = (t - UP) / (DOWN - UP); return (end + lean) * (1 - (1 - u) ** 1.3); }
  const v = (t - DOWN) / (1 - DOWN);
  return end + lean * Math.cos(v * Math.PI * 3) * (1 - v) ** 2;
}

/** Frames for the coin and for its shadow. */
export function coinPath(side) {
  const end = TURNS * 360 + (side === 'tails' ? 180 : 0);
  const marks = [...Array.from({ length: 61 }, (_, i) => i / 60), UP, DOWN].sort((a, b) => a - b);
  const coin = [];
  const shadow = [];
  for (const offset of marks) {
    const h = heightAt(offset);
    const up = Math.max(0, h);
    coin.push({ offset, transform: `translateY(${(-h * RISE).toFixed(2)}%) scale(${(1 + up * 0.16).toFixed(3)}) rotateX(${turnAt(offset, end).toFixed(2)}deg) rotateY(${(up * 9).toFixed(2)}deg)` });
    shadow.push({ offset, transform: `scale(${(1 - up * 0.45).toFixed(3)})`, opacity: Number((1 - up * 0.6).toFixed(3)) });
  }
  return { coin, shadow };
}
