import { afterAll, beforeAll, expect, it } from 'vitest';
import { Commentary, InningsRecord } from '../../src/database/models.js';
import { boot, range, until } from '../helpers.js';

// The real simulator with an AI that is slow and often wrong.
let t;
beforeAll(async () => {
  t = await boot({
    runner: true,
    env: { BALL_INTERVAL_MS: '60' },
    aiCall: async ({ prompt, schema }) => {
      await new Promise((r) => { setTimeout(r, 700); });
      if (!schema.properties.lines) throw new Error('down');
      return JSON.stringify({ lines: JSON.parse(prompt).map((b) => ({ id: b.id, text: b.id % 2 ? `${b.batter} faces up to ${b.bowler}.` : `${b.batter} moves to 999!` })) });
    },
  });
});
afterAll(() => t.close());

it('bowls on its own, keeps the beat while AI is slow, and never invents', async () => {
  const c = t.ws('matchId=demo&since=0');
  await until(() => c.balls.length > 60, 15_000);
  const gaps = c.balls.slice(-40).map((b, i, a) => (i ? b.ts - a[i - 1].ts : 0));
  expect(Math.max(...gaps)).toBeLessThan(600); // under one AI call
  expect(c.seqs).toEqual(range(1, c.seqs.at(-1)));
  const lines = await until(async () => {
    const rows = await Commentary.find().sort({ seq: 1 }).lean();
    return rows.length > 30 && rows;
  });
  expect(lines.map((l) => l.seq)).toEqual(range(1, lines.length)); // one line per ball
  expect(lines.some((l) => l.source === 'ai')).toBe(true);
  expect(lines.some((l) => l.text.includes('999'))).toBe(false);
  expect(c.all.some((m) => m.type === 'commentary' && m.ballSeq === 1) || c.balls[0].commentary).toBeTruthy();
  c.close();
});

it('writes an innings summary with three highlights, then loops', async () => {
  const c = t.ws('matchId=demo');
  await until(() => c.all.some((m) => m.type === 'innings_summary'), 40_000);
  const { summary } = c.all.find((m) => m.type === 'innings_summary');
  expect(summary.highlights).toHaveLength(3);
  await until(() => c.balls.some((b) => b.loop === 2), 50_000);
  expect(c.seqs).toEqual(range(c.seqs[0], c.seqs.at(-1)));
  expect(await InningsRecord.countDocuments({ loop: 1 })).toBe(2);
  c.close();
}, 100_000);

it('restarting resumes the sequence', async () => {
  await t.rt.runner.stop();
  const { seq } = (await t.api.get('/api/matches/demo')).body.match;
  expect((await t.matches.bowl('demo')).seq).toBe(seq + 1);
});
