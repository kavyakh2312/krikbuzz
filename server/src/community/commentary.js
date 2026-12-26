import { z } from 'zod';
import { build } from '../../../shared/community/engine.js';
import { SETTINGS } from '../../../shared/community/settings.js';
import { ROLES } from '../../../shared/community/words.js';
import { SECTORS } from '../../../shared/community/wheel.js';
import { isGrounded } from '../modules/ai/grounding.js';
import { publicEvent, setupOf } from './service.js';

/*
 * AI lines for friendly matches. Every ball already has a line written by code, so this
 * is only ever an improvement, and it gives way to the main matches: it stops while their
 * AI is paused, and has its own small allowance.
 *
 * No typed text goes to the AI. It is told "[batter]" and "[bowler]", and the line is
 * kept that way: names go in when it is shown. So nothing anyone types can steer the AI, no
 * player's name leaves here, and a player who is renamed is renamed in old lines too.
 */
const SYSTEM = `You write live cricket commentary for friendly matches. For each ball in the input write ONE lively line of at most 20 words, the way a friend on the boundary would call it.
Write a real sentence. Do not read the facts out as a list, and vary how the lines open. In this style:
"[batter] finds the gap towards cover and they run two."
"Gone! [bowler] gets through and [out] is bowled."
"Nothing doing for [batter], well bowled [bowler]."
"Six! [batter] sends that one from [bowler] all the way over the rope."
Rules:
- Use only the facts given for that ball. Mention where the ball went only if "direction" is given, in the same words.
- Players are written as [batter], [bowler], [out] and [fielder]. Use only the ones listed in that ball's "players", exactly as written, brackets included. Never invent a name, and never use he, she, his or her.
- If somebody is out, include [out].
- Never mention the shot, the kind of delivery, its speed, an edge, a dropped catch, the crowd, the weather or records: you were not told them.
- Never add a number that is not in that ball's facts.
- Return exactly one line per ball, each with its id.`;

const schema = {
  type: 'object',
  properties: { lines: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, text: { type: 'string' } }, required: ['id', 'text'] } } },
  required: ['lines'],
};
const validate = z.object({ lines: z.array(z.object({ id: z.coerce.number(), text: z.string() })) });

// Small numbers as words, because that is how a caller says them.
const SAY = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const plural = (n, w) => `${SAY[n] ?? n} ${w}${n === 1 ? '' : 's'}`;

function result(b) {
  const parts = [];
  if (b.wicket) parts.push(`WICKET, [out] is out ${{ lbw: 'leg before wicket (LBW)', 'hit twice': 'for hitting the ball twice', obstructing: 'obstructing the field' }[b.wicket.type] ?? b.wicket.type}${b.wicket.type === 'caught' && b.wicket.by?.[0] === b.bowler ? ' by [bowler]' : b.wicket.by?.length ? ' by [fielder]' : ''}`);
  if (b.kind === 'wide') parts.push(b.extras.wides > 1 ? `wide, ${plural(b.extras.wides, 'run')} in all` : 'wide');
  if (b.kind === 'noball') parts.push('no-ball');
  if (b.batRuns) parts.push(b.boundary === 6 ? 'six runs, over the boundary' : b.boundary === 4 && b.batRuns === 4 ? 'four runs, to the boundary' : `${plural(b.batRuns, 'run')} off the bat${b.overthrow ? ', with overthrows' : ''}`);
  if (b.extras.byes) parts.push(plural(b.extras.byes, 'bye'));
  if (b.extras.legByes) parts.push(plural(b.extras.legByes, 'leg bye'));
  return parts.join(', ') || 'no run';
}

/** What the AI is told about a ball, without anybody's name. */
export function factsOf(b) {
  const players = Object.keys(ROLES).filter((r) => ROLES[r](b));
  const told = result(b);
  return {
    players, result: players.includes('[fielder]') ? told : told.replace(' by [fielder]', ''),
    ...(b.shot?.touch === 'hit' && b.shot.sector != null && { direction: `towards ${SECTORS[b.shot.sector].toLowerCase()}` }),
    ...(b.freeHit && { note: 'this was a free hit' }),
    score: `${b.score.runs} for ${b.score.wickets}`,
    ...(b.overDone && { endOfOver: `${plural(b.overRuns, 'run')} from the over` }),
  };
}

const NEVER = /\b(he|she|his|her|him|hers|yorker|bouncer|googly|full toss|short ball|good length|length|off[- ]?stump|leg[- ]?stump|outside off|inside|outside|spin(s|ning)?|seam(s|ing)?|swing(s|ing)?|drives?|drove|driven|pull(s|ed)?|hook(s|ed)?|sweep(s|ing)?|swept|flick(s|ed)?|cuts?|glance[sd]?|first|second|third(?! man)|another|again|back[- ]to[- ]back|consecutive|loft(s|ed)?|slog(s|ged)?|edge[sd]?|nick(s|ed)?|drop(s|ped)?|chance|appeals?|review(s|ed)?|umpire|defend(s|ed)?|block(s|ed)?|leaves|left alone|km\/?h|kph|mph|pace|fast|slow(er)?|crowd|stadium|fans?|hat-?trick|maiden|records?|milestone|fifty|century|win(s|ning)?|won|lost|loses|deep|slips?|gully|long-?(on|off)|short leg|air|high|ground|diving|dives?|stunning catch)\b/i;
const PLACES = [/\bthird man\b/i, /\bpoint\b/i, /\bcovers?\b/i, /\bmid-?off\b/i, /\bmid-?on\b/i, /\bmid-?wicket\b/i, /\bsquare leg\b/i, /\bfine leg\b/i];
const CLAIMS = [
  [/\b(six|sixer|maximum)\b/i, (b, f) => b.boundary === 6 || /\b(6|six)\b/.test(f)],
  [/\bfours?\b/i, (b, f) => b.boundary === 4 || /\b(4|four)\b/.test(f)],
  [/\b(boundary|rope|fence)\b/i, (b) => Boolean(b.boundary)],
  [/\b(wicket|gone|departs?|dismissed|out|walks back|falls)\b/i, (b) => Boolean(b.wicket)],
  [/\b(caught|catch(es)?|held|taken)\b/i, (b) => b.wicket?.type === 'caught'],
  [/\b(caught and bowled)\b/i, (b) => b.wicket?.by?.[0] === b.bowler],
  [/\b(lbw|leg before|plumb)\b/i, (b) => b.wicket?.type === 'lbw'],
  [/\bstump(s|ed|ing)?\b/i, (b) => ['stumped', 'bowled'].includes(b.wicket?.type)],
  [/\bstump(ed|ing)\b/i, (b) => b.wicket?.type === 'stumped'],
  [/\brun[- ]out\b/i, (b) => b.wicket?.type === 'run out'],
  [/\b(clean bowled|castled|timber|(?<!well )bowled (\[|him|out)|is bowled)/i, (b) => b.wicket?.type === 'bowled'],
  [/\bhit[- ]wicket\b/i, (b) => b.wicket?.type === 'hit wicket'],
  [/\bobstruct/i, (b) => b.wicket?.type === 'obstructing'],
  [/\bwides?\b/i, (b) => b.kind === 'wide'],
  [/\bno[- ]ball\b/i, (b) => b.kind === 'noball'],
  [/\bleg[- ]byes?\b/i, (b) => b.extras.legByes > 0],
  [/\bbyes?\b/i, (b) => b.extras.byes + b.extras.legByes > 0],
  [/\bfree[- ]hit\b/i, (b) => b.freeHit],
  [/\boverthrows?\b/i, (b) => Boolean(b.overthrow)],
  [/\b(dot ball|dot|no run|scoreless|nothing)\b/i, (b) => b.runs === 0],
  [/\bsingle\b/i, (b) => b.batRuns === 1],
  [/(?<!that |this )\bone\b/i, (b, f) => b.batRuns === 1 || /\b(1|one)\b/.test(f)],
  [/\b(end of|ends|closes|from) the over\b/i, (b) => b.overDone],
  [/\b(target|chase|chasing|need(s|ed)?)\b/i, () => false],
];

// A capital letter opens every sentence, so an invented name could hide there. Only these may open one.
const OPENERS = new Set('a after all an and at big but bowled boundary bye byes caught easy end extra extras five four free good gone great in it just leg lbw lovely nice no nothing off on one only out over overthrows quick quiet run runs safe short simple single six smart steady stumped that the there they three tidy tight two up well what wicket wide with'.split(' '));
const opens = (text) => text.split(/(?<=[.!?:])\s+/).every((x) => { const [, w] = /^["'“‘]?([\p{L}\p{N}]+)/u.exec(x) ?? []; return !w || OPENERS.has(w.toLowerCase()); });

/** The line, or null if it says anything that was not recorded. */
export function readLine(text, b, facts) {
  if (typeof text !== 'string' || text.length < 8 || text.length > 180 || /[<>{}\n]/.test(text)) return null;
  const used = text.match(/\[[^\]]*\]?/g) ?? [];
  if (!used.length || used.some((u) => !facts.players.includes(u))) return null;
  if (b.wicket ? !used.includes('[out]') : used.includes('[out]')) return null;
  const said = Object.values({ ...facts, players: '' }).join('. ');
  if (NEVER.test(text) || CLAIMS.some(([re, ok]) => re.test(text) && !ok(b, said))) return null;
  if (PLACES.some((re, i) => re.test(text) && !(facts.direction && b.shot.sector === placeOf(i)))) return null;
  if (/\btowards?\b|\bthrough the\b|\bpast\b|\bside\b/i.test(text) && !facts.direction) return null;
  if (!/[.!]$/.test(text.trim()) || /WICKET|LBW\)|\bbowls to \[batter\],/.test(text)) return null; // the facts read back, not a sentence
  if (!opens(text)) return null;
  if (!isGrounded(text.replace(/\[|\]/g, ''), `${said} batter bowler out fielder`)) return null;
  return text.trim();
}
const ORDER = ['third man', 'point', 'cover', 'mid-off', 'mid-on', 'midwicket', 'square leg', 'fine leg'];
const placeOf = (i) => SECTORS.findIndex((s) => s.toLowerCase() === ORDER[i]);

const LATE = 180_000; // a line for a ball bowled longer ago than this isn't worth asking for
const BATCH = 12;

export class CommunityCommentary {
  /** `ai` is for friendly matches only, though it counts towards the same day. `main` is the main matches' AI, looked at but never used. */
  constructor({ service, ai, main, log, now = Date.now }) {
    Object.assign(this, { service, ai, main, log, now });
    this.waiting = new Map(); // "match ball" -> when it may be written about
    this.day = { on: '', used: 0 };
    this.stats = { asked: 0, written: 0, refused: 0 };
    service.onScored = (id, events) => this.add(id, events);
  }

  start() { this.timer = setInterval(() => this.run().catch((err) => this.log?.info({ err: err.message }, 'friendly commentary kept its automatic lines')), 60_000 / SETTINGS.aiPerMinute); this.timer.unref(); }

  stop() { clearInterval(this.timer); }

  /** New balls wait a moment for their direction. A corrected ball is written about again. */
  add(id, events) {
    if (!this.ai.enabled) return;
    const at = this.now() + SETTINGS.directionWaitMs + 1000;
    for (const e of events) for (const seq of e.type === 'ball' ? [e.seq] : e.type === 'revise' ? e.data.changes.filter((c) => c.event).map((c) => c.target) : []) this.waiting.set(`${id} ${seq}`, at);
    while (this.waiting.size > 200) this.waiting.delete(this.waiting.keys().next().value);
  }

  /** One request at most: the latest due balls of the match that has waited longest. */
  async run() {
    const now = this.now();
    for (const [k, at] of this.waiting) if (now - at > LATE) this.waiting.delete(k);
    const today = new Date(now).toISOString().slice(0, 10);
    if (this.day.on !== today) this.day = { on: today, used: 0 };
    if (!this.main.available || !this.ai.spare || this.day.used >= SETTINGS.aiPerDay) return 0;
    const due = [...this.waiting].filter(([, at]) => at <= now).map(([k]) => k.split(' '));
    if (!due.length) return 0;
    const [id] = due[0];
    const wanted = due.filter(([m]) => m === id).map(([, seq]) => Number(seq)).slice(-BATCH);
    for (const [m, seq] of due) if (m === id) this.waiting.delete(`${m} ${seq}`);

    const m = await this.service.models.Match.findById(id).lean();
    if (!m || m.hidden) return 0;
    const events = await this.service.events(id);
    const seen = events.at(-1).seq;
    const { feed } = build(setupOf(m), events.map(publicEvent));
    const balls = feed.filter((b) => b.type === 'ball' && b.kind !== 'dead' && !b.deliberate && wanted.includes(b.seq)).map((b) => ({ b, facts: factsOf(b) }));
    if (!balls.length) return 0;
    this.day.used += 1;
    this.stats.asked += 1;
    const { lines } = await this.ai.generateJson({ system: SYSTEM, schema, validate, prompt: JSON.stringify(balls.map(({ b, facts }) => ({ id: b.seq, ...facts }))), timeoutMs: Math.max(20_000, this.ai.timeoutMs) });
    let written = 0;
    for (const { b, facts } of balls) {
      const text = readLine(lines.find((l) => l.id === b.seq)?.text, b, facts);
      if (!text) { this.stats.refused += 1; continue; }
      await this.service.keepLine(id, { ball: b.seq, seen, text });
      written += 1;
    }
    this.stats.written += written;
    return written;
  }
}
