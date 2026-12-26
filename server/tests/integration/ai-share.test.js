import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { Commentary, Setting } from '../../src/database/models.js';
import { CommentaryService } from '../../src/modules/ai/commentary.js';
import { DailyUse } from '../../src/modules/ai/dailyUse.js';
import { AiProvider } from '../../src/modules/ai/provider.js';
import { SummaryService } from '../../src/modules/ai/summary.js';
import { DEMO_TEAMS } from '../../src/modules/cricket/teams.js';
import { MatchRunner } from '../../src/simulator/runner.js';
import { boot, until } from '../helpers.js';

const log = pino({ level: 'silent' });
const quiet = { publish() {} };
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Answers every kind of request properly, and remembers which kinds came. */
function standIn() {
  const asked = [];
  const call = async ({ schema, prompt }) => {
    const [kind] = Object.keys(schema.properties);
    asked.push(kind);
    return JSON.stringify({ lines: { lines: [] }, sentences: { sentences: kind === 'sentences' && JSON.parse(prompt) }, blocked: { blocked: false }, query: { query: 'unanswerable' }, answer: { answer: 'It is close.' } }[kind]);
  };
  return { asked, call, count: (kind) => asked.filter((k) => k === kind).length };
}
const plain = { system: '', prompt: '[]', schema: { properties: { lines: {} } }, validate: { parse: (x) => x } };

describe('sharing the day’s requests', () => {
  let t;
  let ai;
  let dbName;
  beforeEach(async () => {
    dbName = `t_share_${randomUUID().slice(0, 8)}`;
    ai = standIn();
    t = await boot({ dbName, aiCall: ai.call, env: { AI_REQUESTS_PER_DAY: '10' } });
  });
  afterEach(() => t.close());
  const spend = async (n) => { for (let i = 0; i < n; i += 1) await t.ai.generateJson(plain); };
  const comment = () => new CommentaryService({ ai: t.ai, bus: quiet, log }).run('demo', DEMO_TEAMS, { batch: 1 });

  it('stops commentary and summaries at 70%, and leaves the rest for chat and Ask', async () => {
    await t.bowl(1);
    await comment();
    await spend(5);
    await t.bowl(1);
    await comment();
    expect(ai.count('lines')).toBe(7);
    await t.bowl(1);
    await comment();
    expect(ai.count('lines')).toBe(7);

    while (!(await t.bowl(1))[0].inningsComplete);
    await comment();
    await new SummaryService({ ai: t.ai, bus: quiet, log }).run('demo', DEMO_TEAMS);
    expect(ai.asked).toHaveLength(7);
    expect((await Commentary.findOne({ matchId: 'demo', seq: 3 }).lean()).source).toBe('auto');

    const fan = await t.fan();
    await t.api.post('/api/matches/demo/chat').set(fan.auth).send({ text: 'What a shot' }).expect(201);
    await t.api.post('/api/matches/demo/ask').set(fan.auth).send({ question: 'which lad clobbered it' }).expect(200);
    expect([ai.count('blocked'), ai.count('query')]).toEqual([1, 1]);
  });

  it('stops friendly matches at the same point', async () => {
    await t.community.ready;
    const { commentary } = t.community;
    commentary.stop();
    const look = vi.spyOn(commentary.service.models.Match, 'findById');
    const due = () => { commentary.waiting.set('nomatch 1', 0); commentary.waiting.set('nomatch 1', Date.now()); return commentary.run(); };
    await due();
    expect(look).toHaveBeenCalledTimes(1);
    await spend(7);
    await due();
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('remembers the count after a restart', async () => {
    await spend(7);
    await until(async () => (await Setting.findById(/^ai-requests /).lean())?.value === 7);
    await t.close();
    t = await boot({ dbName, aiCall: ai.call, env: { AI_REQUESTS_PER_DAY: '10' } });
    expect(t.ai.spare).toBe(false);
    expect(t.ai.available).toBe(true);
  });

  it('counts what every server uses, and requests that fail', async () => {
    const other = new DailyUse({ limit: 10, log });
    const failing = new AiProvider({}, { use: other, call: async () => 'not json' });
    await expect(failing.generateJson({ ...plain, retries: 1 })).rejects.toThrow();
    await other.saved;
    await spend(1);
    await t.ai.use.saved;
    expect(t.ai.use.used).toBe(3);
  });

  it('starts again at midnight Pacific time, when Google does', async () => {
    let now = Date.parse('2026-12-27T07:59:00Z');
    const use = new DailyUse({ limit: 10, log, now: () => now });
    for (let i = 0; i < 7; i += 1) use.add();
    await use.saved;
    expect(use.spare).toBe(false);
    now += 2 * 60_000;
    expect(use.spare).toBe(true);
    use.add();
    await use.saved;
    expect(use.used).toBe(1);
    expect((await Setting.find({ _id: /^ai-requests / }).lean()).map((s) => s._id)).toEqual(['ai-requests 2026-12-27']);
  });

  it('an answer doesn’t wait for the count, or fail with it', async () => {
    const broken = vi.spyOn(Setting, 'findOneAndUpdate').mockImplementation(() => ({ lean: () => Promise.reject(new Error('database away')) }));
    await spend(7);
    expect(t.ai.spare).toBe(false); // still counted here
    broken.mockRestore();
  });

  it('is 500 a day unless told otherwise, and 0 means no limit', async () => {
    expect(loadEnv({}).AI_REQUESTS_PER_DAY).toBe(500);
    expect(() => loadEnv({ AI_REQUESTS_PER_DAY: '-5' })).toThrow('AI_REQUESTS_PER_DAY');
    const use = new DailyUse({ limit: 0, log });
    for (let i = 0; i < 2000; i += 1) use.add();
    expect(use.spare).toBe(true);
  });
});

describe('when nobody is watching', () => {
  it('the AI is not asked at all, until somebody opens the match', async () => {
    const ai = standIn();
    const t = await boot({ aiCall: ai.call, runner: true, env: { BALL_INTERVAL_MS: '80' } }); // faster, and the balls count as a backlog, which never uses the AI
    await until(async () => (await Commentary.countDocuments({ matchId: 'demo' })) >= 48, 20_000);
    expect(ai.asked).toEqual([]);
    const c = t.ws('matchId=demo');
    await until(() => ai.count('lines') > 0);
    c.close();
    await t.close();
  });

  it.each([
    ['somebody is here', { viewers: 1 }, { batch: 5, ai: true }],
    ['nobody is here', { viewers: 0 }, { batch: 24, ai: false }],
    ['nobody is here, but another server may have viewers', { viewers: 0, redis: true }, { batch: 24, ai: true }],
    ['this process serves no viewers itself', { redis: true }, { batch: 5, ai: true }],
  ])('%s', async (_name, { viewers, redis }, want) => {
    const commentary = { run: vi.fn(async () => 0), stats: {} };
    const summaries = { run: vi.fn(async () => false) };
    const idle = async () => {};
    const bus = { on() {}, off() {}, sub: redis ? {} : null };
    const matches = { pulse: async () => ({ seq: 0, bowler: null, age: Infinity, midOver: false }), bowl: async () => ({ overComplete: false }), release: idle };
    const r = new MatchRunner({ matches, bus, log, commentary, summaries, predictions: { settle: idle }, cleaner: { run: idle }, push: { onBall: idle }, hub: viewers === undefined ? null : { viewers: () => viewers }, jobsMs: 20 });
    await r.start();
    await until(() => summaries.run.mock.calls.length);
    await pause(20);
    await r.stop();
    expect(commentary.run.mock.lastCall[2]).toEqual(want);
    expect(summaries.run.mock.lastCall[2]).toEqual({ ai: want.ai });
  });
});
