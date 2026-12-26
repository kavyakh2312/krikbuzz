import { z } from 'zod';
import { Ball, Commentary, Match } from '../../database/models.js';
import { isGrounded, list, NUMBER_WORDS, numbersIn, rosterWords, wordsIn } from './grounding.js';

const SYSTEM = `You write live cricket commentary. For each ball in the input write ONE lively line of at most 22 words.
Rules:
- Use only the facts given for that ball. Name the batter, or the bowler when a wicket falls.
- Never mention where the ball went, the shot, the delivery type, its speed, the crowd, the weather or records: you were not told them.
- Never add a number, score, milestone or player that is not in that ball's facts.
- Return exactly one line per ball, each with its id.`;

const schema = {
  type: 'object',
  properties: {
    lines: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, text: { type: 'string' } }, required: ['id', 'text'] } },
  },
  required: ['lines'],
};
const validate = z.object({ lines: z.array(z.object({ id: z.coerce.number(), text: z.string() })) });

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function describe(b) {
  if (b.wicket) return `WICKET, ${b.wicket.player} is out ${b.wicket.text} for ${b.wicket.runs} from ${plural(b.wicket.balls, 'ball')}${b.runs ? `, ${plural(b.runs, 'run')} completed` : ''}`;
  if (b.kind === 'wide') return b.runs > 1 ? `wide, ${b.runs} runs in total` : 'wide, 1 run';
  if (b.kind === 'noball') return `no-ball${b.batRuns ? `, plus ${b.batRuns} off the bat` : ''}, free hit next`;
  if (b.extras.byes) return plural(b.extras.byes, 'bye');
  if (b.extras.legByes) return plural(b.extras.legByes, 'leg bye');
  if (b.batRuns === 6) return 'SIX runs';
  if (b.batRuns === 4) return 'FOUR runs';
  return b.batRuns ? plural(b.batRuns, 'run') : 'dot ball, no run';
}

function facts(seq, b) {
  const bat = b.batters.find((x) => x.id === b.batter.id);
  return {
    id: seq, bowler: b.bowler.name, batter: b.batter.name, result: describe(b),
    batterNow: `${bat.runs} off ${bat.balls}`,
    score: `${b.score.team} ${b.score.runs}/${b.score.wickets}`,
    ...(b.overComplete ? { endOfOver: `${b.overRuns} runs from over ${b.over}` } : {}),
    ...(b.matchComplete ? { matchResult: b.result.text } : {}),
  };
}

/** Built from the ball itself; used when the AI is off, over quota, or wrong. */
export function autoLine(seq, b) {
  const { batter, bowler, score } = b;
  const v = (...options) => options[seq % options.length];
  const total = `${score.short} ${score.runs}/${score.wickets}`;
  let line;
  if (b.wicket) line = v(`Gone! ${b.wicket.player} ${b.wicket.text}, out for ${b.wicket.runs}. ${total}.`, `Wicket! ${b.wicket.player} departs for ${b.wicket.runs}, ${b.wicket.text}. ${total}.`);
  else if (b.kind === 'wide') line = v(`${bowler.name} strays and gives away ${plural(b.runs, 'wide')}.`, `Wide called against ${bowler.name}. ${total}.`);
  else if (b.kind === 'noball') line = `No-ball from ${bowler.name}${b.batRuns ? `, and ${batter.name} adds ${b.batRuns}` : ''}. Free hit to come.`;
  else if (b.batRuns === 6) line = v(`Six! ${batter.name} takes on ${bowler.name} and clears the rope.`, `Maximum for ${batter.name}! ${total}.`);
  else if (b.batRuns === 4) line = v(`Four! ${batter.name} finds the boundary off ${bowler.name}.`, `${batter.name} picks up four. ${total}.`);
  else if (b.extras.byes || b.extras.legByes) line = `${describe(b)[0].toUpperCase()}${describe(b).slice(1)} added to the total. ${total}.`;
  else if (b.batRuns) line = v(`${batter.name} takes ${b.batRuns} off ${bowler.name}.`, `${plural(b.batRuns, 'run')} to ${batter.name}. ${total}.`);
  else line = v(`Dot ball. ${bowler.name} keeps ${batter.name} quiet.`, `No run. ${bowler.name} to ${batter.name}.`, `${batter.name} can't score off ${bowler.name}.`);
  if (b.matchComplete) line += ` ${b.result.text}!`;
  else if (b.overComplete) line += ` ${plural(b.overRuns, 'run')} from the over.`;
  return line;
}

export const commentaryRequest = (balls) => ({ system: SYSTEM, schema, validate, prompt: JSON.stringify(balls.map((d) => facts(d.seq, d.data))) });

// A line may use the ball's own words and these, which say nothing about it, or are checked in TRUE_IF.
const LIVELY = list(`a an the and as against at by for from in of off on to with after before into out up it its is are was be has have had that this there they them their now here just only well
run ball over bowl bowled bowling bowler bat batter batting batted deliver delivery delivered face faced play played score scored scoring scoreboard total tally extra side end
hit smash smashes smashed crash crashes crashed hammer hammered strike struck launch launches launched blast blasted find found collect collected pick picked take took taken get got gotten grab grabbed add added adding manage managed help helped earn
bring bringing brought give given gave away go gone goe come came move moved keep kept hold held send sent sail sailed race raced reach reaches reached make made cross
massive huge big mighty superb brilliant great lovely fine good nice clean tight quiet easy simple smart pressure frustrate frustrated deny denied stop stopped
six sixer maximum four boundary rope fence single one two three dot no not nothing fail failed cannot can't unable
start started begin began open opened finish finishes finished close closed complete completed end ended final last first
rotate rotated strike change
another again yet more still finally
wide no-ball noball free next bye leg signalled signaled called conceded concede yield yielded grant granted leak leaked cost drift stray strayed scamper scampered
wicket breakthrough depart departed departure dismiss dismisses dismissed dismissal remove removed claim claimed fall fell pack packing pavilion caught catch lbw stumped stumping run-out castled timber gone mark`);
const HITS = 'collects?|smash(?:es|ed)?|hits?|finds?|hammers?|crash(?:es|ed)?|launch(?:es|ed)?|blasts?|rotates?|scores?|runs|adds?|faces?|plays?|manages?|scampers?|moves?|departs?|earns?|(?:is|was) (?:out|gone|dismissed|caught|bowled|stumped|run out|lbw)|cannot|can\'t|fails?|gets off';
const BOWLS = 'bowls?|delivers?|dismisses|removes?|concedes?|yields?|leaks?|strays?|drifts?|denies|frustrates?|sends';
const TAKES = 'strikes?|takes?|gets?|picks?|claims?|grabs?|dismisses|removes?|sends';
const TRUE_IF = [
  [/\b(six|sixer|maximum)\b/i, (b) => b.batRuns === 6 || said(b).has(6)],
  [/\b(boundary|rope|fence)\b/i, (b) => Boolean(b.boundary)],
  [/\b(single|one run)\b|(?<!\b(?:cannot|can't|unable to|fails to)\b.{0,12})\ba run\b/i, (b) => b.runs === 1],
  [/\bdot\b|\bno runs?\b|\bnothing\b|\b(cannot|can't|unable|fails?|failed)\b|\bquiet\b|\bden(y|ies|ied)\b|\bstop(s|ped)?\b|\bfrustrat/i, (b) => b.runs === 0 && !b.wicket],
  [/\bnot\b/i, () => false],
  [/\b(wicket|breakthrough|departs?|departed|departure|dismiss\w*|removed?s?|claim(s|ed)?|falls?|fell|packing|pavilion|gone|castled|timber|caught|catch|lbw|stump\w*|run[- ]out|is out|out for|was out)\b/i, (b) => Boolean(b.wicket)],
  [/\b(caught and bowled|c ?(&|and) ?b)\b/i, (b) => /^c & b/.test(b.wicket?.text ?? '')],
  [/\bhit[- ]wicket\b/i, (b) => b.wicket?.type === 'hit wicket'],
  [/\b(caught|catch)\b/i, (b) => b.wicket?.type === 'caught'],
  [/\b(lbw|leg before)\b/i, (b) => b.wicket?.type === 'lbw'],
  [/\bstump(ed|ing)\b/i, (b) => b.wicket?.type === 'stumped'],
  [/\brun[- ]out\b/i, (b) => b.wicket?.type === 'run out'],
  [/\b(clean bowled|bowled (him|out)|bowls out|(is|was|been) bowled|castled|timber)\b/i, (b) => b.wicket?.type === 'bowled'],
  [/\bwides?\b/i, (b) => b.kind === 'wide'],
  [/\bno-?ball\b|\bfree hit\b/i, (b) => b.kind === 'noball'],
  [/(?<!leg[- ])\bbyes?\b/i, (b) => Boolean(b.extras.byes)],
  [/\bleg[- ]byes?\b/i, (b) => Boolean(b.extras.legByes)],
  [/\boff the mark\b/i, (b) => b.batRuns > 0 && now(b).runs === b.batRuns],
  [/\b(rotat\w+|change)\b/i, (b) => b.runs % 2 === 1 && !b.overComplete],
  [/\b(end|finish|close|complete)(s|es|d|ed)?\b|\b(final|last) ball\b/i, (b) => b.overComplete || b.matchComplete],
  [/\b(final|last|first)\b(?! ball)/i, () => false],
  [/\b(start|begin|open)(s|ed)?\b|\bbegan\b|\bfirst ball\b/i, (b) => /\.1$/.test(b.label) || now(b).balls === 1],
  [/\b(another|again|yet|more|still|finally)\b/i, (b, before) => Boolean(before) && before.innings === b.innings && !before.wicket && !b.wicket && before.kind === b.kind && before.runs === b.runs && before.batRuns === b.batRuns],
];
const now = (b) => b.batters.find((x) => x.id === b.batter.id);
const said = (b) => numbersIn(Object.values({ ...facts(0, b), id: '' }).join('. '));

/** Every number has to be the right kind of number, not just one that appears somewhere in the facts. */
function numbersFit(text, b) {
  const own = now(b);
  const w = b.wicket;
  const rest = text.replace(b.matchComplete ? b.result.text : /$^/, '').replace(/\b(\d+)\/(\d+)\b/g, (all) => (all === `${b.score.runs}/${b.score.wickets}` ? '' : ' 999 '))
    .replace(/\b(\d+) (?:runs )?(?:off|from) (\d+)\b/g, (all, r, n) => ([own, w].some((x) => x && x.runs === Number(r) && x.balls === Number(n)) ? '' : ' 999 '));
  for (const m of rest.matchAll(/\d+(?:\.\d+)?/g)) {
    const n = Number(m[0]);
    const [before, after] = [rest.slice(0, m.index), rest.slice(m.index + m[0].length)];
    const fits = /\bover\s*$/i.test(before) ? n === b.over
      : /^[a-z ]*\bover\b/i.test(after) && b.overComplete ? n === b.overRuns
        : /\b(to|on|reaches|now)\s*$/i.test(before) ? n === own.runs && before.lastIndexOf(b.batter.name.split(' ').at(-1)) > before.lastIndexOf(b.bowler.name.split(' ').at(-1))
          : w ? (/^ balls?\b/i.test(after) ? n === w.balls : n === w.runs) : n === b.runs || (n === b.batRuns && n > 0);
    if (!fits) return false;
  }
  return true;
}

/** The bowler bowls, the batter bats, and a catch belongs to whoever took it. */
function rolesFit(text, b) {
  const after = (name, verbs) => new RegExp(`${name.split(' ').at(-1)}(?:'s|’s)? (?:finally |just |then )?(?:${verbs})\\b`, 'i').test(text);
  if (after(b.bowler.name, HITS) || after(b.batter.name, BOWLS)) return false;
  if (after(b.bowler.name, TAKES) && !(b.wicket && b.wicket.type !== 'run out')) return false;
  if (b.wicket && (after(b.wicket.player, BOWLS) || new RegExp(`${b.wicket.player.split(' ').at(-1)} (?:${TAKES})\\b`, 'i').test(text))) return false;
  const by = /\b(caught|run out|stumped|catch) by ([\p{L}'’-]+(?: [\p{L}'’-]+)?)/iu.exec(text);
  const fielder = /^(?:c|st) (?!&)(.+?) b |\((.+)\)/.exec(b.wicket?.text ?? '');
  return !by || Boolean(fielder && (fielder[1] ?? fielder[2]).includes(by[2].replace(/['’]s$/, '').split(' ').at(-1)));
}

/** Reject a line that adds anything the ball data does not say. `before` is the ball before this one, if known. */
export function acceptLine(text, seq, b, roster, before = null) {
  if (typeof text !== 'string' || text.length < 8 || text.length > 200 || /[<>{}\n]|https?:|www\./i.test(text)) return false;
  if (b.wicket && !text.includes(b.wicket.player.split(' ').at(-1))) return false;
  const { id, ...own } = facts(seq, b);
  const source = Object.values(own).join('. ');
  const known = new Set(wordsIn(source));
  if (!wordsIn(text).every((w) => known.has(w) || LIVELY.has(w) || NUMBER_WORDS.has(w))) return false;
  if (TRUE_IF.some(([re, ok]) => re.test(text) && !ok(b, before))) return false;
  return numbersFit(text, b) && rolesFit(text, b) && isGrounded(text, source, { roster });
}

export class CommentaryService {
  constructor({ ai, bus, log }) {
    Object.assign(this, { ai, bus, log });
    this.stats = { ai: 0, auto: 0 };
  }

  /** Write lines for the next uncommented balls. Runs beside the feed, never inside it. Without `ai`, our own lines. */
  async run(matchId, teams, { batch = 6, ai = true } = {}) {
    const last = await Commentary.findOne({ matchId }).sort({ seq: -1 }).select('seq').lean();
    // Compare numbers first: this runs every second, and fetching balls just to
    // count them would use up a free Atlas cluster's transfer allowance.
    const { seq: latest } = await Match.findById(matchId).select('seq').lean();
    if (latest - (last?.seq ?? 0) < batch) return 0;
    const balls = await Ball.find({ matchId, seq: { $gt: last?.seq ?? 0, $lte: latest } }).sort({ seq: 1 }).limit(120).lean();
    // After downtime, clear the backlog without spending AI quota on old balls.
    const useAi = balls.length <= 30;
    const chunk = balls.slice(0, useAi ? 24 : 120);
    const lines = new Map();
    if (useAi && ai && this.ai.spare) {
      try {
        const out = await this.ai.generateJson({
          ...commentaryRequest(chunk), retries: 1, timeoutMs: Math.max(20_000, this.ai.timeoutMs),
        });
        out.lines.forEach((l) => lines.set(l.id, l.text.trim()));
      } catch (err) {
        this.log?.info({ err: err.message }, 'commentary fell back to automatic lines');
      }
    }
    const roster = rosterWords(teams);
    for (const [i, { seq, data }] of chunk.entries()) {
      const ok = lines.has(seq) && acceptLine(lines.get(seq), seq, data, roster, chunk[i - 1]?.data);
      const source = ok ? 'ai' : 'auto';
      const text = ok ? lines.get(seq) : autoLine(seq, data);
      this.stats[source] += 1;
      try {
        await Commentary.create({ matchId, seq, text, source });
      } catch (err) {
        if (err.code === 11000) continue; // another worker already wrote this one
        throw err;
      }
      this.bus.publish({ type: 'commentary', matchId, ballSeq: seq, text, source });
    }
    return chunk.length;
  }
}
