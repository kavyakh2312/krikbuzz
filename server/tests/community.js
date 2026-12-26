import { build } from '../../shared/community/engine.js';

/** Two teams of `n`: a1, a2… bat first against b1, b2… */
export function setup(n = 5, { overs = 5, rules = {}, chose = 'bat' } = {}) {
  const team = (id) => ({ id, name: `Team ${id.toUpperCase()}`, players: Array.from({ length: n }, (_, i) => ({ id: `${id}${i + 1}`, name: `${id.toUpperCase()}${i + 1}`, hand: i % 3 === 1 ? 'left' : 'right', keeper: i === 1 })) });
  return { teams: [team('a'), team('b')], overs, rules, toss: { winner: 'a', chose } };
}

/** A match written the way a scorer would score it. */
export class Score {
  constructor(n, options) { this.setup = setup(n, options); this.events = []; this.seq = 0; }

  get state() { return build(this.setup, this.events); }

  get inn() { return this.state.innings.at(-1); }

  get last() { return this.state.feed.at(-1); }

  add(event) {
    const next = [...this.events, { at: 1000 + this.seq, ...event, seq: this.seq + 1 }];
    build(this.setup, next);
    this.events = next;
    this.seq += 1;
    return this;
  }

  start(openers = ['a1', 'a2'], bowler = 'b1') { return this.add({ type: 'start', openers, bowler }); }

  ball(event) {
    const s = this.state;
    if (s.needs === 'bowler' && !event.bowler) this.add({ type: 'bowler', player: s.likely ?? s.bowling.find((b) => !b.barred).id });
    return this.add({ type: 'ball', kind: 'valid', ...event });
  }

  runs(...list) { list.forEach((n) => this.ball(n === 4 || n === 6 ? { off: 'bat', boundary: n } : { off: 'bat', ran: n })); return this; }

  dots(n) { for (let i = 0; i < n; i += 1) this.ball({}); return this; }

  wicket(type, rest = {}, wicket = {}) {
    const s = this.inn;
    const off = type === 'caught' ? 'bat' : undefined;
    return this.ball({ off, ...rest, wicket: { type, out: s.facing, ...wicket } });
  }
}
