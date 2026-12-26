import { createHash, randomBytes, randomInt } from 'node:crypto';
import { HttpError } from '../common/errors.js';
import { build, effective, RuleError } from '../../../shared/community/engine.js';
import { SETTINGS } from '../../../shared/community/settings.js';
import { resultText } from '../../../shared/community/words.js';
import { checkNames } from './names.js';

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const makeId = (n) => Array.from(randomBytes(n), (b) => LETTERS[b % LETTERS.length]).join('');
const hash = (secret) => createHash('sha256').update(secret).digest('hex');
const key = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const tokens = (s) => key(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** A decision about the toss. Whatever the coin showed stays with it. */
const decided = (old, input) => {
  const coin = old?.side ? { side: old.side, at: old.at } : null;
  if (!input) return coin ? { status: 'tossed', ...coin } : old?.status === 'skipped' ? old : null;
  return { status: 'done', ...coin, winner: input.winner, chose: input.chose };
};
const decision = (toss) => [toss?.winner ?? null, toss?.chose ?? null, toss?.status === 'skipped'];
const COLOURS = { a: '#2f6fd0', b: '#e08a2c' };

/** The same answer for a match that isn't there and one this person may not see. */
const missing = () => new HttpError(404, 'match_not_found', 'There is no match here.');
const forbidden = (message) => new HttpError(403, 'forbidden', message);

export const publicEvent = (e) => ({ seq: e.seq, at: e.at, type: e.type, ...e.data });
export const setupOf = (m) => ({ teams: m.teams, overs: m.overs, rules: m.rules, toss: m.toss });

/** What each person may do. Roles belong to one match; the site's own admin role gives nothing here. */
export function roleOf(m, user) {
  if (!user) return { owner: false, scorer: false, member: false, playerId: null };
  const uid = String(user._id);
  const owner = m.ownerId === uid;
  const mine = m.members.find((x) => x.userId === uid);
  return { owner, scorer: owner || Boolean(mine?.roles.includes('scorer')), member: owner || Boolean(mine), playerId: owner ? m.owner?.playerId ?? null : mine?.playerId ?? null };
}

export function canSee(m, user) {
  const { owner, member } = roleOf(m, user);
  if (m.status === 'draft') return owner;
  return member || (m.visibility === 'public' && !m.hidden);
}

export class CommunityService {
  constructor({ models, bus, log, now = Date.now, coin = () => (randomInt(2) ? 'heads' : 'tails') }) {
    Object.assign(this, { models, bus, log, now, coin });
    this.locks = new Map();
    this.reads = new Map();
    this.logs = new Map(); // the latest matches' events, so a crowd never re-reads them
  }

  /** One change to a match at a time in this process. Unique indexes settle it between processes. */
  async #alone(id, work) {
    const before = this.locks.get(id) ?? Promise.resolve();
    const mine = before.then(work, work);
    const tail = mine.catch(() => {});
    this.locks.set(id, tail);
    try { return await mine; } finally { if (this.locks.get(id) === tail) this.locks.delete(id); }
  }

  /**
   * Every event of a match, in order. Only what is new is read from the database, and
   * everyone who asks in the same instant, such as a crowd told of a ball, shares one read.
   */
  events(id) {
    let read = this.reads.get(id);
    if (!read) {
      // Nobody may join once the question is on its way: its answer could be older than the news they bring.
      read = new Promise((resolve) => { setImmediate(resolve); }).then(() => { this.reads.delete(id); return this.#read(id); });
      this.reads.set(id, read);
    }
    return read;
  }

  async #read(id) {
    const have = this.logs.get(id) ?? [];
    const fresh = await this.models.Event.find({ matchId: id, seq: { $gt: have.at(-1)?.seq ?? 0 } }).sort({ seq: 1 }).lean();
    const known = this.logs.get(id) ?? [];
    const all = [...known, ...fresh.filter((e) => e.seq > (known.at(-1)?.seq ?? 0))];
    this.logs.delete(id);
    this.logs.set(id, all);
    if (this.logs.size > 200) this.logs.delete(this.logs.keys().next().value);
    return all;
  }

  async #load(id) {
    const m = typeof id === 'string' && id.length <= 20 ? await this.models.Match.findById(id).lean() : null;
    if (!m) throw missing();
    return m;
  }

  async see(id, user) {
    const m = await this.#load(id);
    if (!canSee(m, user)) throw missing();
    return m;
  }

  async #own(id, user, message = 'Only the match admin can do this.') {
    const m = await this.see(id, user);
    if (!roleOf(m, user).owner) throw forbidden(message);
    return m;
  }

  // Reading

  /** What a viewer gets. Never an account id, an email or who did what. */
  view(m, user) {
    const role = roleOf(m, user);
    const uid = user && String(user._id);
    const holder = m.scoringBy === m.ownerId ? 'the match admin' : m.members.find((x) => x.userId === m.scoringBy)?.name ?? null;
    return {
      id: m._id, name: m.name, description: m.description, city: m.city, ground: m.ground, startsAt: m.startsAt, visibility: m.visibility, status: m.status,
      teams: m.teams, overs: m.overs, rules: m.rules, wheel: m.wheel, toss: m.toss && { status: 'done', ...m.toss }, seq: m.seq, card: m.card, lastAt: m.lastAt, endedAt: m.endedAt, createdAt: m.createdAt,
      quiet: this.#quiet(m),
      you: { owner: role.owner, scorer: role.scorer, member: role.member, playerId: role.playerId, scoring: Boolean(uid) && m.scoringBy === uid, plays: role.owner ? m.owner?.plays ?? null : undefined },
      ...(role.scorer && { scoringBy: m.scoringBy === uid ? 'you' : holder }),
      ...(role.owner && { hidden: m.hidden, members: m.members.map(({ id, name, roles, playerId, at }) => ({ id, name, roles, playerId, at })) }),
    };
  }

  #quiet(m) { return m.status === 'live' && m.lastAt && this.now() - m.lastAt > SETTINGS.quietAfterMs ? m.lastAt : null; }

  cardOf(m) {
    return {
      id: m._id, name: m.name, city: m.city, ground: m.ground, startsAt: m.startsAt, status: m.status, overs: m.overs, side: m.teams[0].players.length,
      teams: m.teams.map(({ id, name, color }) => ({ id, name, color })), card: m.card, lastAt: m.lastAt, endedAt: m.endedAt, quiet: this.#quiet(m), private: m.visibility === 'private',
    };
  }

  async full(id, user) {
    const m = await this.see(id, user);
    const [events, lines] = await Promise.all([this.events(id), this.lines(id)]);
    const head = events.at(-1)?.seq ?? 0;
    if (head > m.seq) Object.assign(m, await this.#save(m, events)); // the server stopped between writing an event and the match
    return { match: this.view(m, user), events: events.map(publicEvent), lines };
  }

  async lines(id) {
    const rows = await this.models.Line.find({ matchId: id }).sort({ ball: 1 }).lean();
    return rows.map(({ ball, seen, text }) => ({ ball, seen, text }));
  }

  /** An AI line for a ball, in place of an older one. */
  async keepLine(id, line) {
    await this.models.Line.updateOne({ matchId: id, ball: line.ball }, { $set: line }, { upsert: true });
    this.#tell({ type: 'line', matchId: id, line });
  }

  /** Public matches only. Live: latest ball first. Upcoming: soonest first. Completed: newest first. */
  async list({ status, q = '', city = '', ground = '', after, limit = 12 }) {
    const find = async (which) => {
      const up = which === 'upcoming';
      const where = { visibility: 'public', hidden: false, status: which };
      const and = tokens(q).slice(0, 6).map((t) => ({ words: { $regex: `^${escape(t)}` } }));
      if (city) where.cityKey = { $regex: `^${escape(key(city))}` };
      if (ground) where.groundKey = { $regex: `^${escape(key(ground))}` };
      const [ms, last] = (after ?? '').split('_');
      if (last && Number.isFinite(Number(ms))) {
        const at = new Date(Number(ms));
        and.push({ $or: [{ sortAt: up ? { $gt: at } : { $lt: at } }, { sortAt: at, _id: { $gt: last } }] });
      }
      if (and.length) where.$and = and;
      const rows = await this.models.Match.find(where).sort({ sortAt: up ? 1 : -1, _id: 1 }).limit(limit + 1).lean();
      const page = rows.slice(0, limit);
      return { matches: page.map((m) => this.cardOf(m)), next: rows.length > limit ? `${+page.at(-1).sortAt}_${page.at(-1)._id}` : null };
    };
    if (status) return find(status);
    const [live, upcoming, completed] = await Promise.all(['live', 'upcoming', 'completed'].map(find));
    return { live, upcoming, completed };
  }

  async mine(user) {
    const uid = String(user._id);
    const rows = await this.models.Match.find({ $or: [{ ownerId: uid }, { 'members.userId': uid }] }).sort({ createdAt: -1 }).limit(100).lean();
    return rows.map((m) => ({ ...this.cardOf(m), you: (({ owner, scorer, playerId }) => ({ owner, scorer, playerId }))(roleOf(m, user)) }));
  }

  // Setting up

  async create(user, input) {
    const uid = String(user._id);
    const today = await this.models.Match.countDocuments({ ownerId: uid, createdAt: { $gt: new Date(this.now() - 86_400_000) } });
    if (today >= SETTINGS.newMatchesPerDay) throw new HttpError(429, 'too_many_matches', `You can create ${SETTINGS.newMatchesPerDay} matches a day.`, { retryAfter: 3600 });
    const blank = {
      _id: makeId(10), ownerId: uid, name: input.name,
      teams: ['a', 'b'].map((id) => ({ id, name: `Team ${id.toUpperCase()}`, color: COLOURS[id], players: [] })),
    };
    const m = await this.models.Match.create({ ...blank, ...this.#details(blank, input) });
    return this.view(m.toObject(), user);
  }

  /** Turns a request into fields to store. Teams keep their ids and colours. */
  #details(m, input) {
    const { teams, you, startsAt, rules, ...rest } = input;
    const set = { ...rest };
    if (startsAt !== undefined) set.startsAt = startsAt ? new Date(startsAt) : null;
    if (rules) set.rules = rules;
    if (input.toss !== undefined) set.toss = decided(m.toss, input.toss);
    if (teams) {
      set.teams = m.teams.map((t, i) => ({ ...t, name: teams[i].name, players: teams[i].players }));
      const ids = set.teams.flatMap((t) => t.players.map((p) => p.id));
      if (new Set(ids).size !== ids.length) throw new HttpError(400, 'invalid_input', 'teams: a player is listed twice');
      if (key(set.teams[0].name) === key(set.teams[1].name)) throw new HttpError(400, 'invalid_input', 'teams: the teams need different names');
      for (const t of set.teams) {
        const names = t.players.map((p) => key(p.name));
        const twice = t.players.find((p, i) => names.indexOf(key(p.name)) !== i);
        if (twice) throw new HttpError(400, 'invalid_input', `teams: ${t.name} has two players called ${twice.name}. Add an initial to one.`);
        if (t.players.filter((p) => p.keeper).length > 1) throw new HttpError(400, 'invalid_input', `teams: ${t.name} has more than one wicket-keeper`);
      }
    }
    const now = { ...m, ...set };
    const everyone = now.teams.flatMap((t) => t.players);
    if (you) set.owner = you.plays ? { plays: true, playerId: you.playerId } : { plays: false, playerId: null };
    if (set.owner?.plays && !everyone.some((p) => p.id === set.owner.playerId)) throw new HttpError(400, 'invalid_input', 'you: choose which player you are');
    checkNames([['match name', set.name], ['description', set.description], ['city', set.city], ['ground', set.ground], ...(set.teams ?? []).flatMap((t) => [['team name', t.name], ...t.players.map((p) => ['player name', p.name])])]);
    set.words = [...new Set([now.name, ...now.teams.map((t) => t.name)].flatMap(tokens))].slice(0, 30);
    set.cityKey = key(now.city ?? '');
    set.groundKey = key(now.ground ?? '');
    if (now.status === 'upcoming') set.sortAt = now.startsAt ?? now.createdAt;
    return set;
  }

  async change(id, user, input) {
    return this.#alone(id, async () => {
      const m = await this.#own(id, user);
      const events = await this.events(id);
      const set = this.#details(m, input);
      if (effective(events).some((e) => e.type === 'start')) {
        const shape = (teams) => teams.map((t) => t.players.map((p) => p.id));
        if ((set.overs !== undefined && set.overs !== m.overs) || (set.toss !== undefined && !same(decision(set.toss), decision(m.toss))) || (set.rules && !same(set.rules, m.rules)) || (set.teams && !same(shape(set.teams), shape(m.teams)))) {
          throw new HttpError(409, 'match_started', 'The match has started. Teams, overs, rules and the toss can’t change now, but names can.');
        }
      }
      if (m.status !== 'draft') this.#ready({ ...m, ...set });
      // Another server may have tossed the coin since this one read the match.
      const coin = set.toss !== undefined && { 'toss.side': m.toss?.side ?? { $exists: false } };
      const next = await this.models.Match.findOneAndUpdate({ _id: id, ...coin }, { $set: set }, { returnDocument: 'after' }).lean();
      if (!next) throw new HttpError(409, 'toss_done', 'The coin has been tossed. Load the match again to see it.');
      this.#tell({ type: 'match', matchId: id });
      return this.view(next, user);
    });
  }

  /** Tosses the coin, once for each match. Asking again, for whatever reason, gets the same side. */
  flip(id, user) {
    return this.#settleToss(id, user, (m) => {
      if (m.toss?.side) return null;
      if (m.toss?.winner) throw new HttpError(409, 'toss_done', 'The toss has already been recorded.');
      return { status: 'tossed', side: this.coin(), at: this.now() };
    });
  }

  /** No toss: nobody won it and nobody chose. Whoever scores says who bats when the match starts. */
  skipToss(id, user) {
    return this.#settleToss(id, user, (m) => {
      if (m.toss?.side) throw new HttpError(409, 'toss_done', 'The coin has been tossed, so the toss can’t be skipped now.');
      return m.toss?.status === 'skipped' ? null : { status: 'skipped', at: this.now() };
    });
  }

  /** `work` gives the new toss, or null when it is already as asked. */
  async #settleToss(id, user, work) {
    return this.#alone(id, async () => {
      const m = await this.#own(id, user, 'Only the match admin can do the toss.');
      const toss = work(m);
      if (!toss) return this.view(m, user);
      if (effective(await this.events(id)).some((e) => e.type === 'start')) throw new HttpError(409, 'match_started', 'The match has started, so the toss can’t change now.');
      // The filter lets only one coin in, even from two servers at once.
      const next = await this.models.Match.findOneAndUpdate({ _id: id, 'toss.side': { $exists: false } }, { $set: { toss } }, { returnDocument: 'after' }).lean();
      if (!next) {
        const now = await this.#load(id);
        work(now); // a skip is refused; a second toss gets the side the first one showed
        return this.view(now, user);
      }
      this.#tell({ type: 'match', matchId: id });
      return this.view(next, user);
    });
  }

  #ready(m, publishing = false) {
    const no = (message) => { throw new HttpError(409, 'not_ready', message); };
    if (!m.visibility) no('Choose who can watch: public or private.');
    if (!m.overs) no('Choose the number of overs.');
    const [a, b] = m.teams;
    const { min } = SETTINGS.players;
    if (a.players.length !== b.players.length) {
      const [short, long] = a.players.length < b.players.length ? [a, b] : [b, a];
      const n = long.players.length - short.players.length;
      no(`${short.name} is ${n} ${n === 1 ? 'player' : 'players'} short. Both teams need the same number.`);
    }
    if (a.players.length < min) no(`Each team needs ${min} players or more.`);
    if (m.rules?.wickets && m.rules.wickets > a.players.length) no('The wicket limit is higher than the number of players.');
    if (publishing && typeof m.owner?.plays !== 'boolean') no('Say how you will take part: scoring only, or scoring and playing.');
    if (m.owner?.plays && ![...a.players, ...b.players].some((p) => p.id === m.owner.playerId)) no('Choose which player you are.');
    for (const x of m.members) if (x.playerId && ![...a.players, ...b.players].some((p) => p.id === x.playerId)) no(`${x.name} has joined as a player. Remove them from the match before taking that player out.`);
  }

  /** From draft to a real match that others can find. */
  async publish(id, user) {
    return this.#alone(id, async () => {
      const m = await this.#own(id, user);
      if (m.status !== 'draft') return this.view(m, user);
      this.#ready(m, true);
      const next = await this.models.Match.findOneAndUpdate({ _id: id }, { $set: { status: 'upcoming', scoringBy: m.ownerId, sortAt: m.startsAt ?? m.createdAt } }, { returnDocument: 'after' }).lean();
      return this.view(next, user);
    });
  }

  async remove(id, user) {
    return this.#alone(id, async () => {
      const m = await this.#own(id, user);
      if ((await this.events(id)).length) throw new HttpError(409, 'match_started', 'The match has started. Abandon it instead: its score is kept.');
      await this.models.Match.deleteOne({ _id: m._id });
      await this.models.Invite.deleteMany({ matchId: id });
      this.#tell({ type: 'access', matchId: id });
    });
  }

  // Scoring

  /** One person scores at a time. Whoever takes over sees every ball so far first. */
  async takeOver(id, user) {
    return this.#alone(id, async () => {
      const m = await this.see(id, user);
      if (!roleOf(m, user).scorer) throw forbidden('Only the match admin or a scorer can score.');
      const next = await this.models.Match.findOneAndUpdate({ _id: id }, { $set: { scoringBy: String(user._id) } }, { returnDocument: 'after' }).lean();
      this.#tell({ type: 'match', matchId: id });
      return this.view(next, user);
    });
  }

  /**
   * Adds events in order: permission, order, rules, save, then tell viewers.
   * An id that is already in the list counts once and gets the same answer.
   * Stops at the first event the rules refuse; the ones before it are kept.
   */
  async score(id, user, { base, events: input }) {
    return this.#alone(id, async () => {
      const m = await this.see(id, user);
      const role = roleOf(m, user);
      const uid = String(user._id);
      if (!role.scorer) throw forbidden('Only the match admin or a scorer can score.');
      if (m.status === 'draft') throw new HttpError(409, 'not_ready', 'Finish setting up the match first.');
      const log = [...await this.events(id)];
      const have = new Map(log.map((e) => [e.id, e]));
      const accepted = input.filter((x) => have.has(x.id)).map((x) => ({ id: x.id, seq: have.get(x.id).seq }));
      const fresh = input.filter((x) => !have.has(x.id));
      if (!fresh.length) return { accepted, seq: log.at(-1)?.seq ?? 0 };
      if (m.scoringBy !== uid) throw new HttpError(409, 'not_scoring', 'Someone else is scoring now. Take over the scoring to carry on.');
      const ids = new Set(input.map((x) => x.id));
      if (log.some((e) => e.seq > base && !ids.has(e.id)) || base > (log.at(-1)?.seq ?? 0)) {
        throw new HttpError(409, 'out_of_date', 'The score has moved on. Here is where it stands.', { seq: log.at(-1)?.seq ?? 0 });
      }
      if (m.endedAt) {
        if (!role.owner) throw forbidden('The match is over. Only the match admin can correct it now.');
        if (this.now() - m.endedAt > SETTINGS.correctForMs) throw new HttpError(409, 'final', 'The time for corrections has passed. This result is final.');
      }

      let refused = null;
      let saved = 0;
      for (const { id: eventId, event } of fresh) {
        const { type, ...data } = event;
        try {
          this.#mayAdd(role, event, log);
          if (type === 'start') await this.#roomForLive(m, log);
          if (type === 'replace') checkNames([['player name', data.in.name]]);
          const e = { matchId: id, seq: (log.at(-1)?.seq ?? 0) + 1, id: eventId, by: uid, at: this.now(), type, data };
          build(setupOf(m), [...log, e].map(publicEvent));
          await this.models.Event.create(e);
          log.push(e);
          saved += 1;
          accepted.push({ id: eventId, seq: e.seq });
        } catch (err) {
          if (err.code === 11000) {
            // Another server may have just saved this very event: a retry that overtook its first try.
            const twin = (await this.events(id)).find((x) => x.id === eventId);
            if (twin?.seq === (log.at(-1)?.seq ?? 0) + 1) {
              log.push(twin);
              accepted.push({ id: eventId, seq: twin.seq });
              continue;
            }
            if (!saved) throw new HttpError(409, 'out_of_date', 'The score has moved on. Here is where it stands.', { seq: (await this.events(id)).at(-1)?.seq ?? 0 });
            break;
          }
          if (!(err instanceof RuleError || err instanceof HttpError)) throw err;
          if (err instanceof HttpError && !accepted.length) throw err;
          refused = { id: eventId, code: err.code, message: err.message, ...(err.seq && err.seq <= (log.at(-1)?.seq ?? 0) && { seq: err.seq }) };
          break;
        }
      }
      if (saved) {
        this.logs.set(id, log);
        await this.#save(m, log);
        this.#tell({ type: 'events', matchId: id, seq: log.at(-1).seq });
        this.onScored?.(id, log.slice(-saved));
      }
      return { accepted, seq: log.at(-1)?.seq ?? 0, ...(refused && { refused }) };
    });
  }

  #mayAdd(role, event, log) {
    if (role.owner) return;
    const endsIt = event.type === 'finish' || event.changes?.some((c) => c.event?.type === 'finish' || log.find((e) => e.seq === c.target)?.type === 'finish');
    if (endsIt) throw forbidden('Only the match admin can abandon or reopen a match.');
  }

  async #roomForLive(m, log) {
    if (log.length) return;
    const live = await this.models.Match.countDocuments({ ownerId: m.ownerId, status: 'live' });
    if (live >= SETTINGS.liveAtOnce) throw new HttpError(409, 'too_many_live', `You have ${live} live matches. Finish one before starting another.`);
  }

  /** Refreshes the copy of the score that lists show. */
  async #save(m, log) {
    const s = build(setupOf(m), log.map(publicEvent));
    const status = { ready: 'upcoming', live: 'live', break: 'live', done: 'completed' }[s.status];
    const lastAt = new Date(log.at(-1).at);
    const endedAt = status === 'completed' ? m.endedAt ?? lastAt : null;
    const set = {
      seq: log.at(-1).seq, status, lastAt, endedAt, sortAt: status === 'live' ? lastAt : endedAt ?? m.startsAt ?? m.createdAt,
      card: s.innings.length ? {
        innings: s.innings.map((i) => ({ team: i.batting, ...i.score, ended: Boolean(i.ended) })), target: s.target, paused: s.paused, break: s.status === 'break',
        result: s.result && { ...s.result, text: resultText(s.result, m.teams) },
      } : null,
    };
    return this.models.Match.findOneAndUpdate({ _id: m._id, seq: { $lte: set.seq } }, { $set: set }, { returnDocument: 'after' }).lean();
  }

  /** Matches nobody has scored for hours end as incomplete. Their admin can reopen them. */
  async closeForgotten() {
    const old = await this.models.Match.find({ status: 'live', lastAt: { $lt: new Date(this.now() - SETTINGS.closeAfterMs) } }).select('_id').limit(50).lean();
    for (const { _id: id } of old) {
      await this.#alone(id, async () => {
        const m = await this.#load(id);
        const log = [...await this.events(id)];
        if (m.status !== 'live' || this.now() - m.lastAt < SETTINGS.closeAfterMs) return;
        const e = { matchId: id, seq: log.at(-1).seq + 1, id: `closed-${log.at(-1).seq + 1}`, by: 'system', at: this.now(), type: 'finish', data: { how: 'incomplete' } };
        await this.models.Event.create(e);
        log.push(e);
        this.logs.set(id, log);
        await this.#save(m, log);
        this.#tell({ type: 'events', matchId: id, seq: e.seq });
      }).catch((err) => { if (err.code !== 11000) this.log.warn({ err: err.message }, 'could not close a forgotten match'); });
    }
    return old.length;
  }

  // People

  async invite(id, user, { role, playerId = null }) {
    const m = await this.#own(id, user);
    if (m.status === 'draft') throw new HttpError(409, 'not_ready', 'Create the match before inviting people.');
    if (playerId && !m.teams.some((t) => t.players.some((p) => p.id === playerId))) throw new HttpError(400, 'invalid_input', 'playerId: that player isn’t in this match');
    if (await this.models.Invite.countDocuments({ matchId: id, off: false, usedAt: null }) >= 100) throw new HttpError(409, 'too_many_links', 'Turn off some links first.');
    const secret = randomBytes(18).toString('base64url');
    const row = await this.models.Invite.create({ _id: makeId(10), matchId: id, role, playerId, hash: hash(secret), expiresAt: role === 'scorer' ? new Date(this.now() + SETTINGS.scorerLinkMs) : null });
    return { ...this.#link(row), secret };
  }

  #link = ({ _id, role, playerId, expiresAt, usedAt, createdAt }) => ({ id: _id, role, playerId, expiresAt, used: Boolean(usedAt), createdAt });

  async invites(id, user) {
    await this.#own(id, user);
    return (await this.models.Invite.find({ matchId: id, off: false }).sort({ createdAt: -1 }).lean()).map(this.#link);
  }

  async turnOff(id, user, inviteId) {
    await this.#own(id, user);
    await this.models.Invite.updateOne({ _id: String(inviteId), matchId: id }, { $set: { off: true } });
  }

  async #opened(secret) {
    const link = await this.models.Invite.findOne({ hash: hash(secret) }).lean();
    const bad = new HttpError(404, 'link_not_working', 'This link doesn’t work any more. Ask the match admin for a new one.');
    if (!link || link.off || link.usedAt || (link.expiresAt && +link.expiresAt < this.now())) throw bad;
    const m = await this.models.Match.findById(link.matchId).lean();
    if (!m) throw bad;
    return { link, m };
  }

  /** What a link is for, before anyone accepts it. */
  async openLink(secret) {
    const { link, m } = await this.#opened(secret);
    return { role: link.role, match: { name: m.name, teams: m.teams.map((t) => t.name) }, player: m.teams.flatMap((t) => t.players).find((p) => p.id === link.playerId)?.name ?? null };
  }

  async accept(user, secret) {
    const { link } = await this.#opened(secret);
    return this.#alone(link.matchId, async () => {
      const { link: now, m } = await this.#opened(secret);
      const uid = String(user._id);
      if (m.ownerId === uid) return { id: m._id };
      const members = m.members.map((x) => ({ ...x }));
      let me = members.find((x) => x.userId === uid);
      if (!me) {
        if (members.length >= SETTINGS.members) throw new HttpError(409, 'match_full', 'This match has as many people as it can hold.');
        members.push(me = { id: makeId(8), userId: uid, name: user.name, roles: [], playerId: null, at: new Date(this.now()) });
      }
      if (now.role === 'player') {
        if (m.owner?.playerId === now.playerId || members.some((x) => x !== me && x.playerId === now.playerId)) throw new HttpError(409, 'player_taken', 'Someone has already joined as this player.');
        me.playerId = now.playerId;
      }
      if (!me.roles.includes(now.role)) me.roles.push(now.role);
      if (now.role !== 'viewer') {
        const used = await this.models.Invite.updateOne({ _id: now._id, usedAt: null }, { $set: { usedAt: new Date(this.now()) } });
        if (!used.modifiedCount) throw new HttpError(404, 'link_not_working', 'This link has been used.');
      }
      await this.models.Match.updateOne({ _id: m._id }, { $set: { members } });
      this.#tell({ type: 'match', matchId: m._id });
      return { id: m._id };
    });
  }

  async removeMember(id, user, memberId) {
    return this.#alone(id, async () => {
      const m = await this.#own(id, user);
      const gone = m.members.find((x) => x.id === memberId);
      if (!gone) throw new HttpError(404, 'not_found', 'That person isn’t in this match.');
      const set = { members: m.members.filter((x) => x !== gone), ...(m.scoringBy === gone.userId && { scoringBy: m.ownerId }) };
      const next = await this.models.Match.findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: 'after' }).lean();
      this.#tell({ type: 'match', matchId: id });
      return this.view(next, user);
    });
  }

  // Reports, for the site's admins

  async report(id, user, { reason }) {
    const m = await this.see(id, user);
    if (m.visibility !== 'public') throw new HttpError(409, 'not_public', 'Only public matches can be reported.');
    await this.models.Report.updateOne({ matchId: id, by: String(user._id) }, { $set: { reason, state: 'open' } }, { upsert: true });
  }

  async reports() {
    const rows = await this.models.Report.find({ state: { $in: ['open', 'hidden'] } }).sort({ createdAt: -1 }).limit(200).lean();
    const matches = new Map((await this.models.Match.find({ _id: { $in: rows.map((r) => r.matchId) } }).lean()).map((m) => [m._id, m]));
    const out = new Map();
    for (const r of rows) {
      const m = matches.get(r.matchId);
      if (!m) continue;
      if (!out.has(m._id)) out.set(m._id, { ...this.cardOf(m), hidden: m.hidden, players: m.teams.flatMap((t) => t.players.map((p) => p.name)), description: m.description, reasons: [] });
      out.get(m._id).reasons.push({ text: r.reason, at: r.updatedAt });
    }
    return [...out.values()];
  }

  async settle(id, hide) {
    const m = await this.models.Match.findOneAndUpdate({ _id: String(id) }, { $set: { hidden: hide } }, { returnDocument: 'after' }).lean();
    if (!m) throw missing();
    await this.models.Report.updateMany({ matchId: m._id }, { $set: { state: hide ? 'hidden' : 'kept' } });
    this.#tell({ type: 'match', matchId: m._id });
  }

  #tell(message) { this.bus.publish(message); }
}
