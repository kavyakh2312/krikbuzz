/*
 * Development only: a contact sheet of any scene, so motion can be checked frame by frame.
 *   npm run dev:client, then /lab.html?type=bowled&from=1.9&to=3.6&n=12&w=400 (add &day for daylight)
 * Not part of the build.
 */
import '@fontsource-variable/sofia-sans-extra-condensed/wght.css';
import { kit, UMPIRE } from './figure.js';
import { LIGHTS, paintFrame, paintGround } from './paint.js';
import { buildScene, idleFrame } from './scene.js';
import { SAMPLES } from './samples.js';

const q = new URLSearchParams(location.search);
const get = (k, d) => Number(q.get(k) ?? d);
const type = q.get('type') ?? 'bowled';
const w = get('w', 400);
document.body.style.cssText = 'margin:0;background:#0c1522;color:#fff;font:12px sans-serif;display:flex;flex-wrap:wrap;gap:4px';
await document.fonts.load("700 12px 'Sofia Sans Extra Condensed Variable'");
const lit = LIGHTS[q.has('day') ? 'light' : 'dark'];
const team = `#${q.get('team') ?? '3f8cff'}`;
const other = `#${q.get('other') ?? 'e8653a'}`;
const ground = paintGround(team, lit);
const kits = { bat: kit(team), field: kit(other), umpire: UMPIRE };
const scene = type === 'idle' ? { duration: 3, reveal: 0, frame: idleFrame } : buildScene(SAMPLES[type], { quick: q.has('quick') });
const [from, to, n] = [get('from', 0), get('to', scene.duration), get('n', 12)];
for (let i = 0; i < n; i += 1) {
  const t = n === 1 ? from : from + ((to - from) * i) / (n - 1);
  const c = document.createElement('canvas');
  c.width = w * devicePixelRatio;
  c.height = c.width * 0.625;
  c.style.width = `${w}px`;
  const f = scene.frame(t);
  f.people.forEach((p) => { p.colours = kits[p.team]; });
  paintFrame(c.getContext('2d'), ground, f, { width: c.width, colours: { bat: team, field: other }, time: t, lit });
  const box = document.createElement('div');
  box.append(c, Object.assign(document.createElement('div'), { textContent: `${type} ${t.toFixed(2)}s${t >= scene.reveal ? ' *' : ''}` }));
  document.body.append(box);
}
document.title = `done ${scene.duration.toFixed(2)} ${scene.reveal.toFixed(2)}`;
