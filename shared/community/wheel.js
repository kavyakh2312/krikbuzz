/*
 * The wagon wheel. The striker is at the centre with the stumps at the top, so a shot
 * straight past the bowler goes down. Directions are degrees from straight, plus to the
 * off side, so they are the same from either end and in every innings. Only the picture
 * swaps sides: the off side is on the left for a right-hander.
 */
export const SECTORS = ['Mid-off', 'Cover', 'Point', 'Third man', 'Fine leg', 'Square leg', 'Midwicket', 'Mid-on'];

/** Sectors run from straight round the off side and back along the leg side, 45 degrees each. */
export const sectorOf = (angle) => Math.min(7, Math.floor((((angle % 360) + 360) % 360) / 45));
export const middleOf = (sector) => (sector < 4 ? sector * 45 + 22.5 : sector * 45 + 22.5 - 360);
export const isOff = (sector) => sector < 4;

const side = (hand) => (hand === 'left' ? 1 : -1);

/** Where a direction is on the picture. `r` is 0 at the bat and 1 at the rope; the centre is 0, 0 and y grows downwards. */
export function toPoint(angle, r, hand = 'right') {
  const a = (angle * Math.PI) / 180;
  return [side(hand) * Math.sin(a) * r, Math.cos(a) * r];
}

/** The direction of a tap. */
export function fromPoint(x, y, hand = 'right') {
  const angle = Math.round((Math.atan2(side(hand) * x, y) * 180) / Math.PI);
  return { angle: angle === -180 ? 180 : angle, distance: Math.round(Math.min(1, Math.hypot(x, y)) * 100) / 100 };
}

/** The shots of an innings or a batter. Runs always come from the ball as it stands now. */
export function shotsOf(feed, { innings, batter, runs, sector } = {}) {
  return feed.filter((b) => b.type === 'ball' && b.shot?.touch === 'hit' && b.shot.sector != null
    && (innings === undefined || b.innings === innings) && (!batter || b.striker === batter)
    && (runs === undefined || (runs === 'W' ? Boolean(b.wicket) : b.batRuns === runs && !b.wicket)) && (sector === undefined || b.shot.sector === sector));
}

/** Runs in each sector, and how much of the batting they cover. Extras are never included. */
export function totals(feed, { innings, batter } = {}) {
  const sectors = Array.from({ length: 8 }, () => ({ runs: 0, shots: 0, fours: 0, sixes: 0 }));
  let all = 0;
  let fours = 0;
  let sixes = 0;
  for (const b of feed) {
    if (b.type !== 'ball' || (innings !== undefined && b.innings !== innings) || (batter && b.striker !== batter)) continue;
    all += b.batRuns;
    const rope = b.off === 'bat' ? b.boundary : 0;
    if (rope === 4) fours += b.batRuns;
    if (rope === 6) sixes += b.batRuns;
    if (b.shot?.touch !== 'hit' || b.shot.sector == null) continue;
    const s = sectors[b.shot.sector];
    s.runs += b.batRuns;
    s.shots += 1;
    if (rope) s[rope === 4 ? 'fours' : 'sixes'] += 1;
  }
  return { sectors, all, fours, sixes, known: sectors.reduce((n, s) => n + s.runs, 0) };
}
