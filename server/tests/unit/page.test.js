import { describe, expect, it } from 'vitest';
import { applyBall, atBreak, ballsUntil, currentStand, mark, result, startOver } from '../../../client/src/utils/match.js';
import { applyDelivery, createMatchState, currentInnings } from '../../src/modules/cricket/engine.js';
import { generateDelivery } from '../../src/modules/cricket/generator.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { publicMatchDetail } from '../../src/modules/matches/match.service.js';

/** Two whole matches: each ball as the socket sends it, and the match as the API gives it afterwards. */
function season() {
  const steps = [];
  for (const loop of [1, 2]) {
    let state = createMatchState(DEMO_TEAMS, { oversPerInnings: 20, loop });
    while (!state.complete) {
      const next = applyDelivery(state, generateDelivery(state));
      state = next.state;
      const seq = steps.length + 1;
      steps.push({ ball: { ...next.ball, seq }, api: publicMatchDetail({ _id: 'demo', title: 'A v B', venue: 'Here', seq, state }), stand: currentInnings(state).partnership });
    }
  }
  return steps;
}
const steps = season();
const runs = (rows) => rows.map(({ id, name, runs: r, balls, wickets, out, dismissal }) => ({ id, name, r, balls, wickets, out, dismissal }));

describe('what the page works out for itself', () => {
  it('has the same score and scorecard as the server after every ball', () => {
    let page = steps[0].api;
    for (const { ball, api: raw } of steps.slice(1)) {
      page = applyBall(page, ball);
      const api = atBreak(raw, ball);
      if (ball.innings === 1 && ball.label === '0.1') { expect(page.score).toEqual(api.score); page = api; } // the page asks for the names in a new match
      const { score, crease, nextPrediction, innings, loop, seq, firstInnings: first } = api;
      expect(page).toMatchObject({ score, crease, nextPrediction, innings, loop, seq, result: api.result, firstInnings: first && { team: first.team, short: first.short, runs: first.runs, wickets: first.wickets } });
      const [mine, theirs] = [page, api].map((m) => m.scorecard.find((c) => c.number === innings));
      expect({ runs: mine.runs, wickets: mine.wickets, extras: mine.extras, falls: mine.fallOfWickets, yetToBat: mine.yetToBat, ended: mine.ended })
        .toEqual({ runs: theirs.runs, wickets: theirs.wickets, extras: theirs.extras, falls: theirs.fallOfWickets, yetToBat: theirs.yetToBat, ended: theirs.ended });
      expect(runs(mine.batters)).toEqual(runs(theirs.batters));
      expect(runs(mine.bowlers)).toEqual(runs(theirs.bowlers));
      expect(mine.overs).toHaveLength(theirs.overs.length);
      if (ball.inningsComplete) page = api; // and again before the chase
    }
  });

  it('keeps the finished total up until the chase begins, and only then', () => {
    const ends = steps.filter(({ ball }) => ball.inningsComplete);
    expect(ends).toHaveLength(4);
    for (const { ball, api } of ends) {
      const shown = atBreak(api, ball);
      if (ball.innings === 2) { expect(shown).toBe(api); continue; } // the match is over: the result stays
      expect(api).toMatchObject({ innings: 2, score: { runs: 0 } });
      expect(shown).toMatchObject({ innings: 1, score: ball.score, firstInnings: null });
      const chase = steps[ball.seq]; // seq counts from 1, so this is the ball after
      expect(atBreak(chase.api, chase.ball)).toBe(chase.api);
      expect(applyBall(shown, chase.ball)).toMatchObject({ innings: 2, score: chase.ball.score, firstInnings: { runs: ball.score.runs } });
    }
  });

  it('knows the partnership after every ball, and says nothing for the moment it can’t', () => {
    let page = steps[0].api;
    let checked = 0;
    for (const { ball, api, stand } of steps.slice(1)) {
      const card = api.scorecard.find((c) => c.number === ball.innings);
      if (!card.ended) expect(currentStand(card)).toEqual({ runs: stand.runs, balls: stand.balls, batters: expect.arrayContaining(stand.batters) });
      else expect(currentStand(card)).toBeNull(); // the last stand is in the list by then
      page = applyBall(page, ball);
      const own = page.scorecard.find((c) => c.number === page.innings);
      if (ball.wicket) { expect(currentStand(own)).toBeNull(); page = api; } // until the refresh that follows a wicket
      else if (!own.ended) { expect(currentStand(own)).toMatchObject({ runs: stand.runs, balls: stand.balls }); checked += 1; }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('counts down to the ball that locks the next over', () => {
    let checked = 0;
    steps.forEach(({ api }, i) => {
      const next = api.nextPrediction;
      const left = ballsUntil(api);
      if (!next || next.innings !== api.innings) { expect(left).toBeNull(); return; }
      const rest = steps.slice(i + 1).map((s) => s.ball);
      const locks = rest.findIndex((b) => b.loop === api.loop && b.innings === next.innings && b.over === next.over);
      if (locks < 0) return; // the innings ended first
      expect(left).toBe(rest.slice(0, locks).filter((b) => b.kind === 'legal').length);
      checked += 1;
    });
    expect(checked).toBeGreaterThan(200);
  });
});

describe('a ball in words', () => {
  const ball = (more) => ({ kind: 'legal', runs: more.batRuns ?? 0, batRuns: 0, extras: { byes: 0, legByes: 0 }, wicket: null, boundary: null, ...more });
  it.each([
    [{}, 'dot', '•', 'Dot ball'],
    [{ batRuns: 1 }, 'run', '1', '1 run'],
    [{ batRuns: 3 }, 'run', '3', '3 runs'],
    [{ batRuns: 4, boundary: 4 }, 'boundary', '4', 'Four'],
    [{ batRuns: 6, boundary: 6 }, 'six', '6', 'Six'],
    [{ runs: 1, extras: { byes: 1, legByes: 0 } }, 'extra', '1b', '1 bye'],
    [{ runs: 2, extras: { byes: 0, legByes: 2 } }, 'extra', '2lb', '2 leg byes'],
    [{ kind: 'wide', runs: 1 }, 'extra', 'wd', '1 wide'],
    [{ kind: 'wide', runs: 5 }, 'extra', '5wd', '5 wides'],
    [{ kind: 'noball', runs: 1 }, 'extra', 'nb', 'No-ball, 1 run'],
    [{ kind: 'noball', runs: 5, batRuns: 4, boundary: 4 }, 'boundary', '4nb', 'No-ball, 5 runs'],
  ])('%j', (more, kind, text, label) => {
    expect(mark(ball(more))).toEqual({ kind, text, label });
    expect(result(ball(more))).toEqual({ kind, text: label });
  });
  it('a wicket names the player to a screen reader, and stays short beside their name', () => {
    const out = ball({ wicket: { player: 'Asha Rao' } });
    expect(mark(out).label).toBe('Wicket, Asha Rao');
    expect(result(out)).toEqual({ kind: 'wicket', text: 'Wicket' });
  });
});

describe('coming back to a page that was left open', () => {
  it('carries on from its last ball when the server still has the next one', () => {
    expect(startOver({ lastSeq: 900, replayFrom: 850 }, 850)).toBe(false);
    expect(startOver({ lastSeq: 900, replayFrom: 900 }, 900)).toBe(false);
  });

  it('loads the match again when the balls it missed are deleted, or the history was reset', () => {
    expect(startOver({ lastSeq: 90_000, replayFrom: 12_000 }, 850)).toBe(true);
    expect(startOver({ lastSeq: 20, replayFrom: 20 }, 850)).toBe(true);
  });
});
