import { describe, expect, it } from 'vitest';
import { chooseScene, idleFor, sceneFor, wordsFor } from '../../../client/src/community/scene.js';
import { ballsOf } from '../../../client/src/community/model.js';
import { Score, setup } from '../community.js';

/** One ball, bowled in a real match and read the way the page reads it. */
function ball(event, { shot, n = 11, change = (s) => s } = {}) {
  const s = change(setup(n));
  const m = new Score(n);
  m.setup = s;
  m.start().ball(event);
  if (shot) m.add({ type: 'shot', ball: m.events.at(-1).seq, ...shot });
  return ballsOf(m.state, { teams: s.teams, rules: s.rules, overs: s.overs }).at(-1);
}
const shown = (scene) => Array.from({ length: Math.floor(scene.duration * 20) }, (_, i) => scene.frame(i / 20));
const afterBat = (scene) => { const hit = scene.cues.find((c) => c.sound === 'bat')?.t ?? 2.19; return shown(scene).filter((_, i) => i / 20 > hit + 0.1); };
const fielders = (f) => f.people.filter((p) => p.role === 'fielder').length;
const four = { off: 'bat', boundary: 4 };
const cover = { touch: 'hit', angle: 60, sector: 1, distance: 1 };

describe('what the picture claims about a real ball', () => {
  it('draws the ball travelling only when somebody recorded where it went', () => {
    expect(afterBat(sceneFor(ball(four))).some((f) => f.ball)).toBe(false);
    expect(afterBat(sceneFor(ball(four, { shot: cover }))).some((f) => f.ball)).toBe(true);
  });

  it('keeps every fielder still when the direction is unknown', () => {
    const scene = sceneFor(ball({ off: 'bat', ran: 2 }));
    const at = (f) => JSON.stringify(f.people.filter((p) => p.role === 'fielder').map((p) => p.at));
    expect(new Set(afterBat(scene).map(at)).size).toBe(1);
  });

  it('sends the ball to the side it was recorded on, for either hand', () => {
    const lefty = (s) => { s.teams[0].players[0].hand = 'left'; return s; };
    const across = (b) => { const seen = afterBat(sceneFor(b)).filter((f) => f.ball); return seen.at(-1).ball.at[0] - 0; };
    const right = across(ball(four, { shot: cover }));
    const left = across(ball(four, { shot: cover, change: lefty }));
    expect(Math.sign(right)).toBe(-Math.sign(left));
    expect(Math.abs(right)).toBeGreaterThan(1);
  });

  it('does not draw a shot that went behind the camera', () => {
    expect(chooseScene(ball(four, { shot: { ...cover, angle: 160, sector: 3 } })).neutral).toBe(true);
  });

  it('shows as many fielders as the side has', () => {
    for (const n of [5, 8, 11]) for (const e of [four, {}, { off: 'bat', ran: 1 }, { kind: 'wide' }]) for (const f of shown(sceneFor(ball(e, { n })))) expect(fielders(f)).toBeLessThanOrEqual(n - 1);
    expect(fielders(idleFor({ side: 5 })(0))).toBe(4);
    expect(fielders(idleFor({})(0))).toBeGreaterThan(4);
  });

  it('gives every kind of ball a picture and true words', () => {
    const words = (e, o) => { const b = ball(e, o); const scene = sceneFor(b); expect(scene.duration).toBeGreaterThan(0); expect(shown(scene).length).toBeGreaterThan(0); sceneFor(b, { quick: true }); return `${wordsFor(b).big}/${wordsFor(b).small}`; };
    expect(words({ kind: 'wide', ran: 2 })).toBe('WD/Wide, 3 runs');
    expect(words({ off: 'none', ran: 2 })).toBe('2/Byes');
    expect(words({ off: 'body', ran: 1 })).toBe('1/Leg bye');
    expect(words({ off: 'bat', ran: 1, boundary: 4, overthrow: true })).toBe('5/Runs, with overthrows');
    expect(words({ kind: 'dead' })).toMatch(/^Dead ball/);
    expect(words({ kind: 'noball', off: 'bat', boundary: 6 })).toMatch(/^SIX\/No-ball/);
    for (const type of ['bowled', 'lbw', 'caught', 'stumped', 'hit wicket', 'hit twice']) expect(words({ wicket: { type, out: 'a1', by: ['caught', 'stumped'].includes(type) ? ['b2'] : [] }, ...(type === 'caught' && { off: 'bat' }), next: 'a3' })).toMatch(/^OUT\//);
    expect(words({ off: 'bat', ran: 1, wicket: { type: 'run out', out: 'a1', by: ['b2'], end: 'striker' }, next: 'a3' })).toMatch(/^OUT\/Run out/);
  });

  it('never says six when overthrows made it six', () => {
    expect(wordsFor(ball({ off: 'bat', ran: 2, boundary: 4, overthrow: true })).big).toBe('6');
    expect(wordsFor(ball({ off: 'bat', ran: 2, boundary: 4, overthrow: true })).kind).toBe('run');
  });
});
