import { describe, expect, it, vi } from 'vitest';
import { Ball } from '../../src/database/models.js';
import { AskService, REFUSAL } from '../../src/modules/ai/ask.js';
import { AiProvider } from '../../src/modules/ai/provider.js';
import { ASK_SET } from '../fixtures/ask-set.js';
import { fill, playChase, truths } from '../askTruths.js';

/* The question set with no AI: right, or refused. Every number is worked out again from the raw balls. */
const { match, balls } = playChase(11);
vi.spyOn(Ball, 'find').mockImplementation(() => { const q = { sort: () => q, limit: (n) => { q.n = n; return q; }, lean: async () => balls.slice(-q.n).reverse().map((data) => ({ data })) }; return q; });
const ask = new AskService({ ai: new AiProvider({ AI_PROVIDER: 'none' }) });
const truth = truths(balls);

describe('every question in the set, without AI', () => {
  it.each(ASK_SET)('%s', async (question, want, plain) => {
    const r = await ask.answer(match, fill(question, match.state));
    if (want.startsWith('no ')) expect(r.answer).not.toContain(want.slice(3));
    else if (want === 'refuse' || (!plain && !r.answered)) expect(r).toMatchObject({ answered: false, answer: REFUSAL });
    else {
      expect(r).toMatchObject({ answered: true, query: want });
      for (const part of truth[want] ?? []) expect(r.answer).toContain(part);
    }
  });
});
