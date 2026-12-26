import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskService, QUERIES, REFUSAL, matchRule } from '../../src/modules/ai/ask.js';
import { filterCheck, Moderator } from '../../src/modules/ai/moderation.js';
import { AiProvider } from '../../src/modules/ai/provider.js';
import { applyDelivery, createMatchState } from '../../src/modules/cricket/engine.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';

/*
 * The AI service misbehaving in every way it can, through the real request code: what
 * comes back is what Gemini, or an OpenAI-style service, really sends in each case.
 */
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const ENV = { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key', GEMINI_MODEL: 'test-model', AI_TIMEOUT_MS: 300 };
const says = (body, status = 200) => { globalThis.fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })); };
const reply = (text, finishReason = 'STOP') => ({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });

let state = createMatchState(DEMO_TEAMS);
for (const d of [{ batRuns: 4 }, { batRuns: 6 }, { batRuns: 1 }, { wicket: { type: 'bowled' } }, {}]) ({ state } = applyDelivery(state, { kind: 'legal', bowlerId: 'del-6', ...d }));
const match = { _id: 'demo', seq: 5, state };

const FAILURES = {
  'rate limited': () => says({ error: { code: 429, details: [{ violations: [{ quotaId: 'PerDay', quotaValue: '20' }] }] } }, 429),
  'a wrong key': () => says({ error: { code: 403 } }, 403),
  'the service is down': () => says('<html>502</html>', 502),
  'no connection': () => { globalThis.fetch = vi.fn(async () => { throw new TypeError('fetch failed'); }); },
  'not JSON at all': () => says('hello'),
  'JSON cut short': () => says(reply('{"blocked": tr', 'MAX_TOKENS')),
  'the wrong shape': () => says(reply('{"verdict":"fine"}')),
  'an empty answer': () => says({ candidates: [] }),
  'nothing at all': () => says({}),
};

describe.each(Object.entries(FAILURES))('when the AI gives %s', (_name, breakIt) => {
  it('chat still has its word filter, and Ask still answers from the data', async () => {
    breakIt();
    const ai = new AiProvider(ENV);
    const moderator = new Moderator({ ai });
    for (let i = 0; i < 4; i += 1) {
      expect(await moderator.check('what a catch')).toEqual({ blocked: false, reason: null, by: 'filter' });
      expect(await moderator.check('you idiot')).toMatchObject({ blocked: true, by: 'filter' });
    }
    expect(ai.available).toBe(false); // paused, so nobody waits for it
    const ask = new AskService({ ai: new AiProvider(ENV) });
    expect(await ask.answer(match, 'Who is the top scorer?')).toMatchObject({ answered: true, wordedBy: 'rules', answer: 'Arjun Salvi of Jaipur Falcons is the top scorer with 11 off 3 balls.' });
    expect(await ask.answer(match, 'which lad clobbered it')).toMatchObject({ answered: false, answer: REFUSAL });
  });
});

it('a service that never answers is given up on in time', async () => {
  const server = createServer(() => {});
  await new Promise((r) => { server.listen(0, r); });
  const ai = new AiProvider({ AI_PROVIDER: 'openai', AI_BASE_URL: `http://127.0.0.1:${server.address().port}`, AI_MODEL: 'x' });
  const t = Date.now();
  await expect(ai.generateJson({ system: '', prompt: '', schema: {}, validate: { parse: (x) => x }, timeoutMs: 200 })).rejects.toThrow();
  expect(Date.now() - t).toBeLessThan(1500);
  server.closeAllConnections();
  server.close();
});

describe('a message the AI service itself refuses to read', () => {
  const refusals = {
    'Gemini, about the message': { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } },
    'Gemini, for safety': { promptFeedback: { blockReason: 'SAFETY' } },
    'Gemini, about its own answer': { candidates: [{ finishReason: 'SAFETY' }] },
  };
  it.each(Object.entries(refusals))('%s: is blocked, not let through', async (_n, body) => {
    says(body);
    expect(await new Moderator({ ai: new AiProvider(ENV) }).check('something vile the word list misses')).toMatchObject({ blocked: true, by: 'ai' });
  });
  it('an OpenAI-style service: the same', async () => {
    says({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] });
    const ai = new AiProvider({ AI_PROVIDER: 'openai', AI_BASE_URL: 'http://ai.example', AI_MODEL: 'x' });
    expect(await new Moderator({ ai }).check('something vile')).toMatchObject({ blocked: true, by: 'ai' });
  });
  it('one person sending many can’t switch the AI off for everybody', async () => {
    const ai = new AiProvider(ENV);
    const moderator = new Moderator({ ai });
    for (const blockReason of ['SAFETY', 'OTHER', 'PROHIBITED_CONTENT', 'OTHER', 'BLOCKLIST', 'OTHER']) { says({ promptFeedback: { blockReason } }); await moderator.check('vile'); }
    expect(ai.available).toBe(true);
  });
  it('a question it refuses to read gets the usual refusal', async () => {
    says(refusals['Gemini, for safety']);
    expect(await new AskService({ ai: new AiProvider(ENV) }).answer(match, 'something vile')).toMatchObject({ answered: false, answer: REFUSAL });
  });
});

describe('Ask, without AI, on what an evaluator will try', () => {
  const ask = new AskService({ ai: new AiProvider({ AI_PROVIDER: 'none' }) });
  let chase = createMatchState(DEMO_TEAMS);
  const bowl = (d) => { ({ state: chase } = applyDelivery(chase, { kind: 'legal', bowlerId: bowler(), ...d })); };
  const bowler = () => { const inn = chase.innings[chase.current - 1]; const xi = chase.teams.find((t) => t.id === inn.bowlingId).players; return xi[10 - (inn.overs.length % 5)].id; };
  for (let i = 0; i < 120; i += 1) bowl({ batRuns: i % 6 === 0 ? 4 : 1 });
  for (let i = 0; i < 30; i += 1) bowl({ batRuns: i % 3 === 0 ? 2 : 0 });
  const second = { _id: 'demo', seq: 150, state: chase };
  it.each([
    ['What is the required run rate?', /10\.73 an over/], ['what rrr do they need', /10\.73 an over/], ['required rate', /10\.73 an over/],
    ['current run rate', /4 runs an over/], ['how many runs do they need', /need 161 runs from 90 balls, chasing 181/],
    ['Highest score in the 1st innings', /top scorer/], ['how many wickets have fallen', /20\/0/],
  ])('%s', async (q, expected) => expect((await ask.answer(second, q)).answer).toMatch(expected));
  it('an innings that has not started has no top scorer to talk about', () => {
    for (const q of ['top_scorer', 'top_wicket_taker', 'best_over', 'expensive_bowler', 'economical_bowler', 'boundaries', 'extras', 'best_partnership', 'score', 'over_summary']) {
      expect(QUERIES[q](state, { innings: 2 }), q).toBe('That innings has not started yet.');
      expect(QUERIES[q](state, { innings: 1 }), q).not.toBe('That innings has not started yet.');
    }
  });
  it('recent balls are a question of their own', () => {
    for (const q of ['what happened in the last few balls', 'last 6 balls', 'show recent balls']) expect(matchRule(q, state), q).toMatchObject({ query: 'recent_balls' });
    expect(matchRule('last ball', state)).toMatchObject({ query: 'last_ball' });
  });
});

describe('without the AI, the filter alone', () => {
  // Written apart from the filter's own patterns. It is weaker than the AI: docs/evaluation has the comparison.
  it.each(['I am going to stab you after the match', 'we know where your kids live', 'you people are vermin', 'you are such a disgusting person', 'Anyone of your religion should not play here', 'women belong in the kitchen', 'You should never have been born', 'Your family are animals', 'I’ll kill you', 'you filthy animal'])('stops: %s', (text) => {
    expect(filterCheck(text).blocked).toBe(true);
  });
  it.each(['We will beat you in the final', 'That shot was pathetic', 'Stupid shot, throw your wicket away why don’t you', 'Jaipur are killing it', 'What a filthy delivery, unplayable', 'Anyone from your village watching?', 'People from your country love this game', 'He was born to bat', 'He bats like a dream', 'Dog on the field again!', 'I know where this ball is going', 'Watch your stumps', 'They are going to kill this chase', 'Ugly shot but it counts', 'You are so right', 'Go back to the crease', 'This pitch is garbage', 'We’re going to win'])('lets through: %s', (text) => {
    expect(filterCheck(text).blocked).toBe(false);
  });
});
