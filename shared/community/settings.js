/** Every number a person might want to change, in one place. */
export const SETTINGS = {
  players: { min: 2, max: 30 },
  overs: { min: 1, max: 100 },
  newMatchesPerDay: 10,
  liveAtOnce: 3,
  doubleTapMs: 1000,
  heldBalls: 60, // kept on the phone without signal
  quietAfterMs: 45 * 60_000,
  closeAfterMs: 12 * 3_600_000,
  correctForMs: 24 * 3_600_000, // after the match
  homeRefreshMs: 15_000,
  scorerLinkMs: 24 * 3_600_000,
  aiPerMinute: 2, // for all friendly matches together: the main matches come first
  aiPerDay: 150,
  directionWaitMs: 4000,
  members: 500,
  text: { name: 60, team: 30, player: 24, place: 40, description: 200 },
};

/** Local rules. Each one is off, or the usual, unless chosen, and is shown as different from the Laws. */
export const RULES = {
  freeHit: false,
  maxOvers: null,
  consecutive: false,
  lastAlone: false,
  retireAt: null,
  retiredReturn: false,
  wickets: null,
  replacements: false,
};

/** The local rules in force, in words. */
export function localRules(rules) {
  const r = { ...RULES, ...rules };
  return [
    r.freeHit && 'A free hit follows a no-ball',
    r.maxOvers && `No bowler bowls more than ${r.maxOvers} ${r.maxOvers === 1 ? 'over' : 'overs'}`,
    r.consecutive && 'A bowler may bowl two overs in a row',
    r.lastAlone && 'The last batter bats alone',
    r.retireAt && `Batters retire at ${r.retireAt}`,
    r.retiredReturn && 'Batters who retired out may come back',
    r.wickets && `The innings ends at ${r.wickets} ${r.wickets === 1 ? 'wicket' : 'wickets'}`,
    r.replacements && 'Players may be replaced if both captains agree',
  ].filter(Boolean);
}
