import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChatMessage, User } from '../../src/database/models.js';
import { ADMIN, boot, range } from '../helpers.js';

let t;
beforeAll(async () => { t = await boot(); await t.bowl(10); });
afterAll(() => t.close());

describe('health and auth', () => {
  it('health is exactly {status: ok}', async () => {
    const r = await t.api.get('/api/health');
    expect([r.status, r.body]).toEqual([200, { status: 'ok' }]);
  });
  it('signup and login return token and user, never the hash', async () => {
    const creds = { email: 'New.Fan@Test.Example', password: 'secret123' };
    const up = await t.api.post('/api/auth/signup').send({ ...creds, name: 'New Fan' });
    expect(up.status).toBe(201);
    expect(up.body).toEqual({ token: expect.any(String), user: { id: expect.any(String), email: 'new.fan@test.example', name: 'New Fan', role: 'fan' } });
    const login = await t.api.post('/api/auth/login').send(creds);
    expect(login.status).toBe(200);
    expect(login.body.user).toEqual(up.body.user);
    expect((await t.api.post('/api/auth/signup').send({ ...creds, name: 'Again' })).status).toBe(409);
  });
  it('signup cannot choose a role', async () => {
    const r = await t.api.post('/api/auth/signup').send({ email: 'sneaky@test.example', password: 'secret123', name: 'S', role: 'admin' });
    expect(r.body.user.role).toBe('fan');
  });
  it('rejects bad input and bad credentials', async () => {
    const post = (p, b) => t.api.post(`/api/auth/${p}`).send(b).then((r) => r.status);
    expect(await post('signup', { email: 'nope', password: 'secret123', name: 'x' })).toBe(400);
    expect(await post('signup', { email: 'a@b.co', password: '123', name: 'x' })).toBe(400);
    expect(await post('login', { email: { $gt: '' }, password: { $gt: '' } })).toBe(400);
    expect(await post('login', { email: ADMIN.email, password: 'wrong-one' })).toBe(401);
    expect(await post('login', { email: 'ghost@test.example', password: 'wrong-one' })).toBe(401);
    expect((await t.api.post('/api/auth/login').type('json').send('{bad')).status).toBe(400);
  });
  it('rejects forged, unsigned and expired tokens, and disabled accounts', async () => {
    const fan = await t.fan();
    const me = (token) => t.api.get('/api/auth/me').set('Authorization', `Bearer ${token}`).then((r) => r.status);
    expect(await me(fan.token)).toBe(200);
    expect(await me(jwt.sign({}, 'wrong-secret', { subject: fan.user.id }))).toBe(401);
    expect(await me(jwt.sign({}, null, { subject: fan.user.id, algorithm: 'none' }))).toBe(401);
    expect(await me(jwt.sign({}, 'development-only-secret-never-used-in-production', { subject: fan.user.id, expiresIn: -1 }))).toBe(401);
    await User.updateOne({ _id: fan.user.id }, { status: 'disabled' });
    expect(await me(fan.token)).toBe(401);
  });
});

describe('matches and balls', () => {
  it('lists demo', async () => {
    const { body } = await t.api.get('/api/matches');
    expect(body.matches[0]).toMatchObject({ id: 'demo', seq: 10, score: { runs: expect.any(Number), overs: expect.any(String) } });
  });
  it('returns every ball after since, in order', async () => {
    const seqs = async (q) => (await t.api.get(`/api/matches/demo/balls${q}`)).body.balls.map((b) => b.seq);
    expect(await seqs('?since=0')).toEqual(range(1, 10));
    expect(await seqs('?since=7')).toEqual([8, 9, 10]);
    expect(await seqs('?since=10')).toEqual([]);
    expect(await seqs('')).toEqual(range(1, 10));
    expect((await t.api.get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await t.api.get('/api/matches/demo/balls?since=abc')).status).toBe(400);
  });
  it('scorecard agrees with the balls', async () => {
    const { balls } = (await t.api.get('/api/matches/demo/balls?since=0')).body;
    const { match } = (await t.api.get('/api/matches/demo')).body;
    expect(balls.reduce((n, b) => n + b.runs, 0)).toBe(match.score.runs);
    expect(balls.filter((b) => b.kind === 'legal')).toHaveLength(match.score.legalBalls);
    expect(balls.every((b) => b.type === 'ball' && b.matchId === 'demo')).toBe(true);
  });
  it('404s as JSON', async () => {
    for (const p of ['/api/matches/none', '/api/matches/none/balls', '/api/matches/none/leaderboard', '/api/nope']) {
      const r = await t.api.get(p);
      expect([r.status, typeof r.body.error.message]).toEqual([404, 'string']);
    }
  });
});

describe('simulate', () => {
  it('is admin only, with the role read from the database', async () => {
    const fan = await t.fan();
    const post = (h = {}) => t.api.post('/api/matches/demo/simulate').set(h).send({});
    expect((await post()).status).toBe(401);
    expect((await post(fan.auth)).status).toBe(403);
    const admin = await t.admin();
    const r = await post(admin.auth);
    expect(r.status).toBe(200);
    expect(r.body.balls[0]).toMatchObject({ type: 'ball', seq: 11 });
    expect((await t.api.get('/api/admin/status').set(fan.auth)).status).toBe(403);
    expect((await t.api.get('/api/admin/status').set(admin.auth)).body).toMatchObject({ storedBalls: 11 });
    await User.updateOne({ email: ADMIN.email }, { role: 'fan' });
    expect((await post(admin.auth)).status).toBe(403);
    await User.updateOne({ email: ADMIN.email }, { role: 'admin' });
  });
});

describe('chat', () => {
  const send = (fan, text) => t.api.post('/api/matches/demo/chat').set(fan?.auth ?? {}).send({ text });
  it('needs login and valid text', async () => {
    const fan = await t.fan();
    expect((await send(null, 'hi')).status).toBe(401);
    expect((await send(fan, '   ')).status).toBe(400);
    expect((await send(fan, 'x'.repeat(281))).status).toBe(400);
  });
  it('allows five in ten seconds, even in parallel', async () => {
    const fan = await t.fan();
    const codes = (await Promise.all(range(1, 8).map((i) => send(fan, `message ${i}`)))).map((r) => r.status).sort();
    expect(codes).toEqual([201, 201, 201, 201, 201, 429, 429, 429]);
    expect((await send(fan, 'more')).headers['retry-after']).toMatch(/^\d+$/);
    expect((await send(await t.fan(), 'someone else is fine')).status).toBe(201);
  });
  it('blocks abuse with 422 and never broadcasts or lists it', async () => {
    const watcher = t.ws('matchId=demo');
    await watcher.opened;
    const fan = await t.fan('Asha');
    expect((await send(fan, 'you are a bastard')).status).toBe(422);
    expect((await send(fan, 'What a catch')).status).toBe(201);
    await expect.poll(() => watcher.all.filter((m) => m.type === 'chat').map((m) => m.message.text)).toEqual(['What a catch']);
    const { messages } = (await t.api.get('/api/matches/demo/chat')).body;
    expect(messages.at(-1)).toMatchObject({ name: 'Asha', text: 'What a catch' });
    expect(messages.some((m) => m.text.includes('bastard'))).toBe(false);
    expect(await ChatMessage.countDocuments({ status: 'blocked' })).toBe(1);
    watcher.close();
  });
});

describe('ask', () => {
  it('answers from stored data', async () => {
    const fan = await t.fan();
    const ask = (question) => t.api.post('/api/matches/demo/ask').set(fan.auth).send({ question });
    const { match } = (await t.api.get('/api/matches/demo')).body;
    const top = Math.max(...match.scorecard[0].batters.map((b) => b.runs));
    expect((await ask('Who is the top scorer?')).body.answer).toContain(String(top));
    expect((await ask('What was the last ball?')).body.answered).toBe(true);
    expect((await ask('Who won the 2019 final?')).body.answered).toBe(false);
    expect((await ask('')).status).toBe(400);
    expect((await t.api.post('/api/matches/demo/ask').send({ question: 'score' })).status).toBe(401);
  });
});
