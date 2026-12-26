import { describe, expect, it } from 'vitest';
import { build } from '../../../shared/community/engine.js';
import { tossText } from '../../../shared/community/words.js';
import { coinPath, FLIGHT } from '../../../client/src/community/coin.js';
import { Score } from '../community.js';

const code = (fn) => { try { fn(); return null; } catch (e) { return e.code; } };
const without = (toss) => { const s = new Score(3); s.setup.toss = toss; return s; };

describe('starting a match', () => {
  it('waits for a decision after the coin has landed', () => {
    expect(code(() => without({ status: 'tossed', side: 'heads' }).start())).toBe('no_toss');
    expect(without({ status: 'done', side: 'heads', winner: 'b', chose: 'bowl' }).start().inn.batting).toBe('a');
  });

  it('without a toss, the start says who bats, and nobody is taken to have won', () => {
    const s = without({ status: 'skipped' });
    expect(code(() => s.start())).toBe('need_side');
    expect(code(() => s.add({ type: 'start', bats: 'c', openers: ['b1', 'b2'], bowler: 'a1' }))).toBe('need_side');
    s.add({ type: 'start', bats: 'b', openers: ['b1', 'b2'], bowler: 'a1' });
    expect(s.inn).toMatchObject({ batting: 'b', bowling: 'a' });
    expect(tossText(s.setup.toss, s.setup.teams)).toBe('No toss');
  });

  it('without a toss, the other side bats second whatever the start says', () => {
    const s = without({ status: 'skipped' });
    s.add({ type: 'start', bats: 'b', openers: ['b1', 'b2'], bowler: 'a1' }).add({ type: 'endInnings', reason: 'declared' });
    s.add({ type: 'start', openers: ['a1', 'a2'], bowler: 'b1' });
    expect(build(s.setup, s.events).innings.map((i) => i.batting)).toEqual(['b', 'a']);
  });

  it('a real toss is not overruled by the start', () => {
    const s = new Score(3).add({ type: 'start', bats: 'b', openers: ['a1', 'a2'], bowler: 'b1' });
    expect(s.inn.batting).toBe('a');
  });
});

describe('the coin in the air', () => {
  const turn = (f) => Number(/rotateX\((-?[\d.]+)deg/.exec(f.transform)[1]);
  const height = (f) => -Number(/translateY\((-?[\d.]+)%/.exec(f.transform)[1]);

  it.each([['heads', 0], ['tails', 180]])('%s: lands on that side, flat and still', (side, face) => {
    const { coin } = coinPath(side);
    expect(turn(coin.at(0))).toBe(0);
    expect(turn(coin.at(-1)) % 360).toBe(face);
    expect(height(coin.at(-1))).toBeCloseTo(0);
    expect(coin.at(-1).offset).toBe(1);
  });

  it('goes up once, comes down, bounces less each time and never sinks', () => {
    const { coin } = coinPath('tails');
    const peaks = coin.filter((f, i) => i && i < coin.length - 1 && height(f) > height(coin[i - 1]) && height(f) >= height(coin[i + 1])).map(height);
    expect(peaks.length).toBe(3);
    expect(peaks[0]).toBeGreaterThan(peaks[1] * 4);
    expect(peaks[1]).toBeGreaterThan(peaks[2]);
    expect(Math.min(...coin.map(height))).toBeGreaterThan(-5);
  });

  it('turns fastest as it leaves the hand and slows before it lands', () => {
    const flight = coinPath('heads').coin.filter((f) => f.offset >= FLIGHT[0] && f.offset <= FLIGHT[1]);
    const speed = (i) => (turn(flight[i + 1]) - turn(flight[i])) / (flight[i + 1].offset - flight[i].offset);
    expect(speed(1)).toBeGreaterThan(speed(flight.length - 3) * 1.2);
  });
});
