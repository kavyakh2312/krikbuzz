import { describe, expect, it } from 'vitest';
import { factsOf, readLine } from '../../src/community/commentary.js';
import { withNames } from '../../../shared/community/words.js';
import { Score } from '../community.js';

function ball(event, shot) {
  const m = new Score(5).start().ball(event);
  if (shot !== undefined) m.add({ type: 'shot', ball: 2, touch: 'hit', angle: shot * 45 + 20, sector: shot, distance: 1 });
  return { b: m.state.feed.find((x) => x.seq === 2), people: m.state.people };
}
const says = (text, event, shot) => { const { b } = ball(event, shot); return readLine(text, b, factsOf(b)); };
const FOUR = { off: 'bat', boundary: 4 };
const CAUGHT = { off: 'bat', wicket: { type: 'caught', out: 'a1', by: ['b3'] }, next: 'a3' };

describe('AI lines for friendly matches', () => {
  it('tells the AI no names at all', () => {
    for (const e of [FOUR, CAUGHT, { kind: 'wide' }, { off: 'bat', ran: 1, wicket: { type: 'run out', out: 'a2', by: ['b2'], end: 'bowler' }, next: 'a3' }]) {
      const { b, people } = ball(e, e === FOUR ? 1 : undefined);
      const sent = JSON.stringify(factsOf(b));
      for (const p of Object.values(people)) expect(sent).not.toContain(p.name);
      expect(sent).not.toMatch(/Team [AB]/);
    }
  });

  it('keeps a line that says only what happened, and fills in the names later', () => {
    const line = says('[batter] finds the boundary towards cover, and [bowler] can only watch.', FOUR, 1);
    const { b, people } = ball(FOUR, 1);
    expect(withNames(line, b, people)).toBe('A1 finds the boundary towards cover, and B1 can only watch.');
    expect(withNames(line, b, { ...people, a1: { name: 'Asha' } })).toMatch(/^Asha finds/);
    expect(says('Gone! [out] is caught by [fielder] off [bowler].', CAUGHT)).toBeTruthy();
    expect(says('No run, [bowler] to [batter].', {})).toBeTruthy();
    expect(says('Nothing doing for [batter], well bowled [bowler].', {})).toBeTruthy();
    expect(says('Six! [batter] sends that one from [bowler] all the way over the rope.', { off: 'bat', boundary: 6 })).toBeTruthy();
    expect(says('Gone! [bowler] gets through and [out] is bowled.', { wicket: { type: 'bowled', out: 'a1' }, next: 'a3' })).toBeTruthy();
    expect(says('[batter] picks up two runs off [bowler].', { off: 'bat', ran: 2 })).toBeTruthy();
    expect(says('[bowler] sends down a wide.', { kind: 'wide' })).toBeTruthy();
  });

  it.each([
    ['a direction nobody recorded', '[batter] hits four towards cover.', FOUR, undefined],
    ['another direction', '[batter] hits four towards point.', FOUR, 1],
    ['a side nobody recorded', '[batter] hits four through the off side.', FOUR, undefined],
    ['a shot', '[batter] drives [bowler] for four.', FOUR, 1],
    ['a six', 'Six! [batter] clears the rope.', FOUR, 1],
    ['a wicket', 'Four, and [batter] is out next.', FOUR, 1],
    ['a number', '[batter] moves to 50 with that four.', FOUR, 1],
    ['a number in words', '[batter] hits four, twenty in the over.', FOUR, 1],
    ['a name', 'Kohli would be proud of that four from [batter].', FOUR, 1],
    ['a name later on', '[batter] hits four, says Kohli.', FOUR, 1],
    ['someone who isn’t in the ball', '[fielder] watches [batter] hit four.', FOUR, 1],
    ['a made-up stand-in', '[captain] hits four.', FOUR, 1],
    ['nobody', 'A fine boundary, four runs.', FOUR, 1],
    ['he or she', '[batter] hits four and he smiles.', FOUR, 1],
    ['what came before', 'Another four for [batter].', FOUR, 1],
    ['a dropped catch', '[batter] is dropped on the way to four.', FOUR, 1],
    ['the wrong way out', '[out] is stumped off [bowler].', CAUGHT, undefined],
    ['a wicket without who is out', 'Wicket! [bowler] strikes, caught.', CAUGHT, undefined],
    ['the facts read back', '[bowler] bowls to [batter], four runs, to the boundary', FOUR, 1],
    ['markup', '<b>[batter]</b> hits four.', FOUR, 1],
    ['a single that wasn’t', '[batter] takes a single.', { off: 'bat', ran: 2 }, undefined],
  ])('refuses %s', (_, text, event, shot) => { expect(says(text, event, shot)).toBe(null); });
});
