import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { LIGHTS } from '../../../client/src/stage/paint.js';
import { createTheme, TOOLBAR } from '../../../client/src/theme.js';
import { DEMO_TEAMS, FEATURE_TEAMS } from '../../src/modules/cricket/teams.js';

const client = new URL('../../../client/', import.meta.url);
const read = (path) => readFileSync(new URL(path, client), 'utf8');

/** A page with a device setting, a store and the tags a theme touches. */
function visit({ saved, dark = false, blocked = false } = {}) {
  const box = new Map(saved === undefined ? [] : [['krikbuzz.theme', saved]]);
  const localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  const listeners = [];
  const media = { matches: dark, addEventListener: (_, fn) => listeners.push(fn) };
  const root = { dataset: {} };
  const tags = { 'color-scheme': [{ content: 'light dark' }], 'theme-color': [{}, {}] };
  return {
    box, root, tags, localStorage,
    start: () => createTheme({ storage: () => { if (blocked) throw new Error('blocked'); return localStorage; }, media, root, meta: (name) => tags[name] }),
    device(isDark) { media.matches = isDark; listeners.forEach((fn) => fn()); },
  };
}

describe('themes', () => {
  it('follows the device until a fan chooses', () => {
    const page = visit({ dark: true });
    const theme = page.start();
    expect(theme.view).toEqual({ choice: 'system', shown: 'dark' });
    expect(page.root.dataset.theme).toBeUndefined();
    page.device(false);
    expect(theme.view).toEqual({ choice: 'system', shown: 'light' });
    expect(page.tags['theme-color'].map((t) => t.content)).toEqual([TOOLBAR.light, TOOLBAR.light]);
    expect(page.box.size).toBe(0); // looking is not choosing
  });

  it('remembers a choice, whatever the device does, until it is System again', () => {
    const page = visit({ dark: true });
    page.start().choose('light');
    const theme = page.start(); // the next visit
    expect(theme.view).toEqual({ choice: 'light', shown: 'light' });
    page.device(false);
    page.device(true);
    expect(theme.view.shown).toBe('light');
    expect(page.root.dataset.theme).toBe('light');
    expect(page.tags['color-scheme'][0].content).toBe('light');
    theme.choose('system');
    expect(theme.view).toEqual({ choice: 'system', shown: 'dark' });
    expect(page.root.dataset).toEqual({});
  });

  it('tells its listeners once per change, and not when nothing changed', () => {
    const page = visit();
    const theme = page.start();
    const heard = [];
    const stop = theme.subscribe((v) => heard.push(v.shown));
    theme.choose('light'); // was light by the device, now by choice
    theme.choose('light');
    theme.choose('dark');
    theme.choose('sepia');
    stop();
    theme.choose('light');
    expect(heard).toEqual(['light', 'dark']);
  });

  it('picks up a choice made in another tab', () => {
    const page = visit();
    const theme = page.start();
    page.box.set('krikbuzz.theme', 'dark');
    theme.sync();
    expect(theme.view).toEqual({ choice: 'dark', shown: 'dark' });
  });

  it('still works for the visit when storage is blocked', () => {
    const theme = visit({ dark: true, blocked: true }).start();
    expect(theme.view.shown).toBe('dark');
    theme.choose('light');
    expect(theme.view.shown).toBe('light');
  });

  it.each([undefined, 'system', 'light', 'dark', 'sepia'])('the script that runs before the first paint agrees with the app (saved: %s)', (saved) => {
    const early = visit({ saved, dark: true });
    runInNewContext(read('public/theme.js'), { localStorage: early.localStorage, document: { documentElement: early.root, querySelector: () => early.tags['color-scheme'][0] } });
    const late = visit({ saved, dark: true });
    late.start();
    expect(early.root.dataset).toEqual(late.root.dataset);
    expect(early.tags['color-scheme']).toEqual(late.tags['color-scheme']);
  });
});

const sheet = read('src/styles/tokens.css');
const tokens = Object.fromEntries([...sheet.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
function colour(name, night) {
  const same = tokens[name].match(/^var\((--[\w-]+)\)$/);
  return same ? colour(same[1], night) : tokens[name].match(/^light-dark\((#[\da-f]{6}), (#[\da-f]{6})\)$/)[night ? 2 : 1];
}
const linear = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// color-mix(in oklab, …), so a team's colour can be checked the way the browser mixes it
const times = (m, v) => m.map((row) => row.reduce((n, k, i) => n + k * v[i], 0));
const oklab = (rgb) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb).map(Math.cbrt));
const fromOklab = (lab) => times([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.7076147010]], times([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.291485548]], lab).map((c) => c ** 3)).map((c) => Math.min(1, Math.max(0, c)));
const mix = (a, b, share) => { const [x, y] = [oklab(linear(a)), oklab(linear(b))]; return fromOklab(x.map((v, i) => v * share + y[i] * (1 - share))); };

const SURFACES = ['--bg', '--bg-2', '--surface', '--elevated'];
const TEXT = 4.5; // WCAG 2.2 AA for text
const SHAPE = 3; // and for lines and shapes that carry meaning
const PAIRS = [
  ...['--text', '--text-2', '--text-3', '--accent', '--warning', '--error', '--live', '--success'].flatMap((ink) => SURFACES.map((on) => [ink, on, TEXT])),
  ...['--text', '--text-2', '--text-3'].map((ink) => [ink, '--fill', TEXT]),
  ['--text', '--fill-2', TEXT], ['--text-3', '--field', TEXT], ['--text-2', '--track', TEXT], ['--text-3', '--track', TEXT], ['--text', '--thumb', TEXT], ['--text-3', '--thumb', TEXT],
  ['--on-accent', '--accent', TEXT], ['--on-accent', '--accent-2', TEXT], ['--on-error', '--error', TEXT], ['--on-error', '--error-2', TEXT], ['--bg', '--text', TEXT],
  ['--success', '--success-soft', TEXT], ['--text', '--accent-soft', TEXT], ['--warning', '--warning-soft', TEXT], ['--error', '--error-soft', TEXT], ['--text', '--error-soft', TEXT], ['--text-2', '--error-soft', TEXT],
  ['--o-run-ink', '--o-run', TEXT], ['--o-four-ink', '--o-four', TEXT], ['--o-six-ink', '--o-six', TEXT], ['--o-wicket-ink', '--o-wicket', TEXT], ['--o-dot-ink', '--o-run', SHAPE],
  ...['--bg', '--surface', '--elevated', '--field'].map((on) => ['--border', on, SHAPE]), ['--o-extra', '--surface', SHAPE], ['--o-extra', '--bg', SHAPE],
  ['--accent', '--track', SHAPE], ['--accent', '--field', SHAPE],
  ...SURFACES.map((on) => ['--heading', on, TEXT]), ['--on-press', '--press', TEXT], ['--on-press', '--press-2', TEXT], ['--press', '--bg', SHAPE], ['--press', '--surface', SHAPE],
  // On leather
  ...['--text', '--hide-text-2', '--hide-text-3', '--hide-accent', '--warning', '--error', '--success'].flatMap((ink) => ['--hide', '--hide-2', '--hide-raised'].map((on) => [ink, on, TEXT, 'leather'])),
  ...['--text', '--hide-text-2', '--hide-text-3'].map((ink) => [ink, '--hide-fill', TEXT, 'leather']), ['--text', '--hide-fill-2', TEXT, 'leather'], ['--text', '--plate', TEXT, 'leather'],
  ['--hide', '--stitch', TEXT, 'leather'], ['--text', '--leather', TEXT, 'leather'], ['--hide-text-2', '--leather', TEXT, 'leather'], ['--text', '--leather-2', TEXT, 'leather'],
  ['--hide-border', '--hide', SHAPE, 'leather'], ['--hide-border', '--hide-raised', SHAPE, 'leather'], ['--hide-accent', '--leather', SHAPE, 'leather'],
];

describe('colours', () => {
  it.each([['day', false], ['night', true]])('every pair the pages use is readable by %s', (_, night) => {
    const weak = PAIRS.map(([ink, on, needs, where]) => [ink, on, contrast(linear(colour(ink, night || where === 'leather')), linear(colour(on, night || where === 'leather'))), needs]).filter(([, , got, needs]) => got < needs);
    expect(weak).toEqual([]);
  });

  it('a team’s colour, toned for the page, stands out in either light', () => {
    const [, day, dark] = sheet.match(/--team-mark: light-dark\(color-mix\(in oklab, var\(--team\) (\d+)%, #000000\), color-mix\(in oklab, var\(--team\) (\d+)%, #141d27\)\)/);
    for (const { name, color } of [...DEMO_TEAMS, ...FEATURE_TEAMS]) {
      for (const on of ['--bg', '--surface', '--fill']) {
        expect(contrast(mix(color, '#000000', day / 100), linear(colour(on, false))), `${name} on ${on} by day`).toBeGreaterThan(SHAPE);
        expect(contrast(mix(color, '#141d27', dark / 100), linear(colour(on, true))), `${name} on ${on} by night`).toBeGreaterThan(SHAPE);
      }
      const [, hide] = sheet.match(/--team-mark: color-mix\(in oklab, var\(--team\) (\d+)%, #ffffff\)/);
      for (const on of ['--hide', '--hide-raised']) expect(contrast(mix(color, '#ffffff', hide / 100), linear(colour(on, true))), `${name} on ${on}`).toBeGreaterThan(SHAPE);
    }
  });

  it('only the token sheet names a raw colour, and every token used exists', () => {
    const files = readdirSync(new URL('src/', client), { recursive: true, withFileTypes: true }).filter((f) => /\.(css|jsx?)$/.test(f.name)).map((f) => [f.name, readFileSync(`${f.parentPath}/${f.name}`, 'utf8')]);
    expect(files.length).toBeGreaterThan(25);
    const known = new Set([...Object.keys(tokens), '--team', '--pad', '--x', '--w', '--digits']); // the last five are set where they are used
    for (const [name, text] of files) {
      for (const [, used] of text.matchAll(/var\((--[\w-]+)/g)) expect(known.has(used), `${name} uses ${used}`).toBe(true);
    }
    const PICTURE = ['paint.js', 'figure.js', 'scene.js', 'samples.js', 'lab.js']; // the animation is a painting with a palette of its own
    const raw = files.filter(([name]) => !['tokens.css', 'theme.js', ...PICTURE].includes(name))
      .flatMap(([name, text]) => [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/gi)].map(([found]) => `${name}: ${found}`));
    expect(raw).toEqual([]);
  });

  it('the browser’s toolbar and the installed app match the page', () => {
    expect(TOOLBAR).toEqual({ light: colour('--bg', false), dark: colour('--bg', true) });
    const html = read('index.html');
    expect(html).toContain(`content="${TOOLBAR.light}" media="(prefers-color-scheme: light)"`);
    expect(html).toContain(`content="${TOOLBAR.dark}" media="(prefers-color-scheme: dark)"`);
    expect(html.indexOf('/theme.js')).toBeLessThan(html.indexOf('/src/main.jsx'));
    expect(JSON.parse(read('public/manifest.json'))).toMatchObject({ background_color: TOOLBAR.dark, theme_color: TOOLBAR.dark });
  });

  it('the ground has everything it needs in both lights', () => {
    const shape = (v) => (Array.isArray(v) ? v.length : typeof v);
    const keys = (lit) => Object.fromEntries(Object.entries(lit).filter(([k]) => k !== 'casts').map(([k, v]) => [k, shape(v)]));
    expect(keys(LIGHTS.light)).toEqual(keys(LIGHTS.dark));
    expect(LIGHTS.light.fans('#7c5cff')).toHaveLength(LIGHTS.dark.fans('#7c5cff').length);
  });
});
