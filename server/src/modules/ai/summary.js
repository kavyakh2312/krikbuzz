import { z } from 'zod';
import { InningsRecord } from '../../database/models.js';
import { rewords } from './grounding.js';
import { formatOvers } from '../cricket/engine.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Three highlights computed from the frozen innings card. */
export function computeHighlights(card) {
  const bat = card.batters.reduce((a, b) => (b.runs > a.runs ? b : a));
  const bowl = card.bowlers.reduce((a, b) => (b.wickets > a.wickets || (b.wickets === a.wickets && b.runs < a.runs) ? b : a));
  const over = card.overs.reduce((a, b) => (b.runs > a.runs ? b : a));
  return [
    `${bat.name} top-scored with ${bat.runs} from ${plural(bat.balls, 'ball')}.`,
    `${bowl.name} was the pick of the bowlers with ${bowl.wickets}/${bowl.runs}.`,
    `Over ${over.over} was the most productive, with ${plural(over.runs, 'run')} off ${over.bowler}.`,
  ];
}

export class SummaryService {
  constructor({ ai, bus, log }) {
    Object.assign(this, { ai, bus, log });
  }

  async run(matchId, teams, { ai = true } = {}) {
    const rec = await InningsRecord.findOne({ matchId, summary: null }).sort({ seq: 1 }).lean();
    if (!rec) return false;
    const { card } = rec;
    const facts = computeHighlights(card);
    const headlineFact = `${card.team} finished on ${card.runs}/${card.wickets} from ${formatOvers(card.legalBalls)} overs.${rec.result ? ` ${rec.result.text}.` : ''}`;
    let texts = [headlineFact, ...facts];
    let source = 'auto';
    if (ai && this.ai.spare) {
      try {
        const out = await this.ai.generateJson({
          system: 'Reword each cricket fact as one vivid sentence for an innings summary. Return the same number of sentences in the same order. Keep every number and name exactly. Add no new number, name or claim.',
          prompt: JSON.stringify(texts),
          schema: { type: 'object', properties: { sentences: { type: 'array', items: { type: 'string' } } }, required: ['sentences'] },
          validate: z.object({ sentences: z.array(z.string().max(300)).length(texts.length) }),
          retries: 1, timeoutMs: Math.max(20_000, this.ai.timeoutMs),
        });
        const names = { people: teams.flatMap((t) => t.players.map((p) => p.name)), teams: teams.map((t) => t.name) };
        texts = texts.map((fact, i) => {
          const s = out.sentences[i].trim();
          if (!rewords(s, fact, names)) return fact;
          source = 'ai';
          return s;
        });
      } catch (err) {
        this.log?.info({ err: err.message }, 'innings summary fell back to computed facts');
      }
    }
    const summary = { headline: texts[0], highlights: texts.slice(1), source };
    await InningsRecord.updateOne({ _id: rec._id }, { $set: { summary } });
    this.bus.publish({ type: 'innings_summary', matchId, summary: publicSummary({ ...rec, summary }) });
    return true;
  }
}

export const publicSummary = (r) => ({ loop: r.loop, innings: r.innings, seq: r.seq, team: r.card.team, ...r.summary });
