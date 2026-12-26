import { describe, expect, it } from 'vitest';
import { awaited, BEFORE, trailOf, viewAt } from '../../../client/src/community/watch.js';
import { Score } from '../community.js';

const matchOf = (m, wheel = true) => ({ teams: m.setup.teams, overs: m.setup.overs, rules: m.setup.rules, toss: m.setup.toss, wheel });

describe('keeping the score behind the picture', () => {
  it('knows the score before a ball, whatever was recorded in between', () => {
    const m = new Score(5).start();
    m.ball({ off: 'bat', boundary: 4 });
    m.add({ type: 'shot', ball: m.events.at(-1).seq, touch: 'hit', angle: 60, sector: 1, distance: 1 });
    m.ball({ off: 'bat', boundary: 6 });
    const match = matchOf(m);
    const { balls } = viewAt(match, m.events);
    const six = balls.at(-1);
    const trail = trailOf(match, m.events, balls);
    // The stage asks for the number before the one it plays (the direction), or the last ball it showed.
    for (const seq of [six.seq - 1, balls[0].seq]) expect(trail.find((t) => t.seq === seq).state.innings[0].runs).toBe(4);
    expect(trail.find((t) => t.seq === BEFORE).state.innings[0].runs).toBe(0);
  });

  it('waits for a direction only while the ball is the newest thing', () => {
    const m = new Score(5).start().ball({ off: 'bat', ran: 1 });
    expect(awaited(matchOf(m), m.events)?.seq).toBe(2);
    expect(awaited(matchOf(m, false), m.events)).toBe(null);
    m.add({ type: 'shot', ball: 2, touch: 'hit', angle: 60, sector: 1, distance: 1 });
    expect(awaited(matchOf(m), m.events)).toBe(null);
  });
});
