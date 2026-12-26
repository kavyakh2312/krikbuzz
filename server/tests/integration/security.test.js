import net from 'node:net';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Ball, ChatMessage, Prediction, PushSubscription, User } from '../../src/database/models.js';
import { boot, connect } from '../helpers.js';

/* Things a hostile visitor would try, against the real app. */
let t;
let fan;
let other;
let friendly; // someone else's private match
const C = '/api/community';
const squad = (id) => [1, 2].map((i) => ({ id: `${id}${i}`, name: `${id === 'a' ? 'Asha' : 'Bilal'} ${i}` }));
beforeAll(async () => {
  t = await boot();
  expect(await t.community.ready).toBe(true);
  await t.bowl(8);
  [fan, other] = [await t.fan('Farhan'), await t.fan('Olivia')];
  friendly = (await t.api.post(`${C}/matches`).set(other.auth).send({ name: 'Private game', visibility: 'private', overs: 2, you: { plays: false }, toss: { winner: 'a', chose: 'bat' }, teams: [{ name: 'Kings', players: squad('a') }, { name: 'Park', players: squad('b') }] }).expect(201)).body.match.id;
  await t.api.post(`${C}/matches/${friendly}/publish`).set(other.auth).send({}).expect(200);
});
afterAll(() => t.close());

// Every route that changes something or shows something private, and who it is for.
const ROUTES = [
  ['post', '/api/matches/demo/simulate', 'admin'], ['get', '/api/admin/status', 'admin'],
  ['get', `${C}/reports`, 'admin'], ['post', `${C}/reports/x/hide`, 'admin'], ['post', `${C}/reports/x/keep`, 'admin'],
  ['get', '/api/auth/me', 'user'], ['post', '/api/matches/demo/predictions', 'user'], ['get', '/api/matches/demo/predictions/me', 'user'], ['post', '/api/matches/demo/chat', 'user'],
  ['post', '/api/matches/demo/ask', 'user'], ['post', '/api/matches/demo/push', 'user'], ['delete', '/api/matches/demo/push', 'user'],
  ['get', `${C}/mine`, 'user'], ['post', `${C}/matches`, 'user'], ['post', `${C}/invites/accept`, 'user'],
  ['patch', `${C}/matches/ID`, 'member'], ['delete', `${C}/matches/ID`, 'member'], ['post', `${C}/matches/ID/publish`, 'member'], ['post', `${C}/matches/ID/toss`, 'member'], ['post', `${C}/matches/ID/toss/skip`, 'member'],
  ['post', `${C}/matches/ID/scoring`, 'member'], ['post', `${C}/matches/ID/events`, 'member'], ['get', `${C}/matches/ID/invites`, 'member'], ['post', `${C}/matches/ID/invites`, 'member'],
  ['delete', `${C}/matches/ID/invites/x`, 'member'], ['delete', `${C}/matches/ID/members/x`, 'member'], ['post', `${C}/matches/ID/ask`, 'member'], ['post', `${C}/matches/ID/report`, 'member'],
];
// Bodies that are fine as far as their shape goes, so only the permission can be what refuses them.
const FINE = { events: { base: 0, events: [{ id: 'made-up-1', event: { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' } }] }, invites: { role: 'scorer' }, ask: { question: 'what is the score' }, report: { reason: 'spam' }, matches: {}, [`ID`]: { name: 'Taken over' } };
const at = (route) => route.replace('ID', friendly);
const bodyFor = (route) => FINE[route.split('/').at(-1)] ?? {};

describe('who may use what', () => {
  it.each(ROUTES)('%s %s is for: %s', async (method, route, who) => {
    const call = (auth) => { const r = t.api[method](at(route)); if (auth) r.set(auth); return method === 'get' ? r : r.send(bodyFor(route)); };
    for (const auth of [null, { Authorization: 'Bearer nonsense' }, { Authorization: `Basic ${fan.token}` }, { Authorization: `Bearer ${fan.token}x` }]) expect((await call(auth)).status).toBe(401);
    const r = await call(fan.auth);
    if (who === 'admin') expect(r.status).toBe(403);
    if (who === 'member') expect(r.status).toBe(404); // not even told that it exists
  });
  it('every route in the code is in this list, or is meant for everyone', () => {
    const open = ['get /api/health', 'post /api/auth/signup', 'post /api/auth/login', 'get /api/push/key', 'get /api/matches', 'get /api/matches/:id', ...['balls', 'feed', 'summaries', 'leaderboard', 'chat'].map((x) => `get /api/matches/:id/${x}`), `get ${C}/matches`, `get ${C}/matches/:id`, `post ${C}/invites/open`];
    const listed = new Set([...open, ...ROUTES.map(([m, r]) => `${m} ${r.replace('/matches/demo', '/matches/:id').replace('/matches/ID', '/matches/:id').replace('invites/x', 'invites/:invite').replace('members/x', 'members/:member').replace('reports/x', 'reports/:id')}`)]);
    const found = [];
    const app = t.rt.server.listeners('request')[0];
    const bases = ['', '/api/auth', '/api/matches', C];
    const walk = (stack) => stack.forEach((layer) => {
      if (layer.route) found.push(...Object.keys(layer.route.methods).map((m) => ({ m, path: layer.route.path })));
      else if (layer.handle?.stack) walk(layer.handle.stack);
    });
    walk(app.router.stack);
    walk(t.community.on.stack);
    expect(found.length).toBeGreaterThan(30);
    const strange = found.filter(({ m, path }) => typeof path === 'string' && !path.includes('*') && !bases.some((b) => listed.has(`${m} ${`${b}${path}`.replace(/\/$/, '')}`)));
    expect(strange).toEqual([]);
  });
});

describe('pretending', () => {
  it('a role, id or match in the body changes nothing', async () => {
    const r = await t.api.post('/api/auth/signup').send({ email: 'sneaky@test.example', password: 'secret123', name: 'Sneaky', role: 'admin', status: 'active', _id: other.user.id });
    expect(r.body.user.role).toBe('fan');
    const { nextPrediction } = (await t.api.get('/api/matches/demo')).body.match;
    await t.api.post('/api/matches/demo/predictions').set(fan.auth).send({ ...nextPrediction, bucket: '11+', userId: other.user.id, points: 999, status: 'scored', matchId: 'feature' }).expect(201);
    expect(await Prediction.find({ userId: other.user.id })).toHaveLength(0);
    expect(await Prediction.findOne({ userId: fan.user.id }).lean()).toMatchObject({ matchId: 'demo', status: 'pending', points: null });
    const said = (await t.api.post('/api/matches/demo/chat').set(fan.auth).send({ text: 'hello', name: 'Admin', userId: other.user.id }).expect(201)).body.message;
    expect(said).toMatchObject({ name: 'Farhan', userId: fan.user.id });
  });
  it('nobody can change or repeat a prediction, or see another fan’s', async () => {
    const { nextPrediction } = (await t.api.get('/api/matches/demo')).body.match;
    expect((await t.api.post('/api/matches/demo/predictions').set(fan.auth).send({ ...nextPrediction, bucket: '0-5' })).status).toBe(409);
    for (const m of ['put', 'patch', 'delete']) expect((await t.api[m]('/api/matches/demo/predictions').set(fan.auth).send({ bucket: '0-5' })).status).toBe(404);
    expect((await t.api.get('/api/matches/demo/predictions/me').set(other.auth)).body.predictions).toEqual([]);
  });
  it('made-up tokens don’t work: another key, no signature, another person’s signature, a query as the id', async () => {
    const [h, , s] = fan.token.split('.');
    const swapped = `${h}.${Buffer.from(JSON.stringify({ sub: other.user.id, exp: 9e9 })).toString('base64url')}.${s}`;
    const secret = 'development-only-secret-never-used-in-production';
    for (const token of [swapped, jwt.sign({}, 'x', { subject: fan.user.id }), jwt.sign({}, secret, { subject: 'not-an-id' }), jwt.sign({}, secret, { subject: fan.user.id, algorithm: 'HS512' })]) {
      expect((await t.api.get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    }
  });
  it('balls can’t be sent in, over HTTP or the live connection', async () => {
    const before = await Ball.countDocuments();
    const c = t.ws('matchId=demo');
    const f = connect(`ws://127.0.0.1:${t.port}/ws/community`);
    await Promise.all([c.opened, f.opened]);
    for (const m of [{ type: 'ball', matchId: 'demo', seq: 9, runs: 6 }, { type: 'chat', matchId: 'demo', message: { text: 'fake' } }, { type: 'event', matchId: friendly, event: { seq: 1 } }]) { c.ws.send(JSON.stringify(m)); f.ws.send(JSON.stringify(m)); }
    await new Promise((r) => { setTimeout(r, 200); });
    expect(await Ball.countDocuments()).toBe(before);
    expect(c.all.filter((m) => m.type === 'chat')).toEqual([]);
    c.close(); f.close();
    for (const m of ['post', 'put', 'patch', 'delete']) expect((await t.api[m]('/api/matches/demo/balls').set(fan.auth).send({ runs: 6 })).status).toBe(404);
  });
  it('a private match stays private on the live connection, with or without a login', async () => {
    for (const token of [undefined, fan.token, 'nonsense', { $ne: 1 }]) {
      const c = connect(`ws://127.0.0.1:${t.port}/ws/community`);
      await c.opened;
      c.ws.send(JSON.stringify({ type: 'watch', matchId: friendly, since: 0, token }));
      expect(await c.closed).toBe(4404);
      expect(JSON.stringify(c.all)).not.toContain('Private game');
    }
  });
});

describe('nonsense', () => {
  const JUNK = [null, [], 0, 'x', { $gt: '' }, { $where: 'sleep(1000)' }, { $ne: null }, '../../etc/passwd', '\u0000', 'x'.repeat(5000), -1, 1e400, [[[[]]]], { __proto__: { admin: true } }];
  const FIELDS = { '/api/auth/login': ['email', 'password'], '/api/auth/signup': ['email', 'password', 'name'], '/api/matches/demo/chat': ['text'], '/api/matches/demo/ask': ['question'], '/api/matches/demo/predictions': ['innings', 'over', 'bucket'], '/api/matches/demo/push': ['endpoint', 'keys'], '/api/matches/demo/simulate': ['balls', 'outcome'], [`${C}/matches`]: ['name', 'teams', 'overs', 'rules', 'toss', 'you', 'visibility'], [`${C}/invites/open`]: ['secret'], [`${C}/invites/accept`]: ['secret'] };
  it('in any field of any form is refused politely, never a server error', async () => {
    const admin = await t.admin();
    const bad = [];
    for (const [route, fields] of Object.entries(FIELDS)) {
      for (const junk of JUNK) for (const body of [junk, Object.fromEntries(fields.map((f) => [f, junk])), ...fields.map((f) => ({ [f]: junk }))]) {
        const r = await t.api.post(route).set(admin.auth).set('content-type', 'application/json').send(JSON.stringify(body) ?? '');
        const plain = typeof junk === 'string' && junk !== '\u0000'; // a message may well be "x"
        if (r.status >= 500 || (r.status < 300 && !plain && !route.endsWith('simulate')) || /at .*\.js|Mongo|Cast|zod/i.test(r.text)) bad.push([route, r.status, JSON.stringify(body)?.slice(0, 60), r.text.slice(0, 80)]);
      }
    }
    expect(bad).toEqual([]);
  }, 60_000);
  it('in an address is too', async () => {
    const paths = ['/api/matches/%E0%A4%A', '/api/matches/%00', '/%E0%A4%A', '/api/matches/demo/balls?since[$gt]=0', '/api/matches/demo/balls?since=1&since=2', '/api/matches/demo/leaderboard?limit=1e9', '/api/matches/__proto__', '/api/matches/constructor', `${C}/matches?q[$regex]=.*`, `${C}/matches?q=${'('.repeat(50)}`, `${C}/matches?after=zzz`, `${C}/matches/%E0%A4%A`];
    for (const p of paths) { const r = await t.api.get(p); expect([p, r.status < 500]).toEqual([p, true]); expect(r.text).not.toMatch(/at .*\.js|node_modules/); }
    expect((await t.api.post('/api/auth/login').set('content-type', 'application/json').send('{"email":')).status).toBe(400);
    expect((await t.api.post('/api/auth/login').send({ email: 'x'.repeat(20_000) })).status).toBe(413);
  });
  it('on the live connection can’t stop the server', async () => {
    for (const path of ['//', '/\\\\[', 'http://[', 'http://a:b', '/ws?matchId=%E0%A4%A', '/ws/community?%', '*', '///ws', '/ws?since=1e999&matchId=demo', `/ws?matchId=${'x'.repeat(3000)}`]) {
      const socket = net.connect(t.port, '127.0.0.1');
      socket.on('error', () => {});
      socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      await new Promise((r) => { setTimeout(r, 60); });
      socket.destroy();
    }
    const c = t.ws('matchId=demo');
    const f = connect(`ws://127.0.0.1:${t.port}/ws/community`);
    await Promise.all([c.opened, f.opened]);
    for (const m of ['', '{', '[]', 'null', '{"type":"watch"}', '{"type":"watch","matchId":{"$ne":1}}', '"ping"', 'x'.repeat(1000)]) { c.ws.send(m); f.ws.send(m); }
    await new Promise((r) => { setTimeout(r, 200); });
    c.close(); f.close();
    expect((await t.api.get('/api/health')).body).toEqual({ status: 'ok' });
  });
});

describe('what gets out', () => {
  it('no password hash, email or other private detail in anything a stranger can read', async () => {
    const texts = [];
    for (const p of ['/api/matches', '/api/matches/demo', '/api/matches/demo/balls', '/api/matches/demo/feed', '/api/matches/demo/chat', '/api/matches/demo/leaderboard', '/api/matches/demo/summaries', `${C}/matches`, `${C}/matches/${friendly}`, '/api/push/key', '/api/nope']) texts.push((await t.api.get(p)).text);
    expect(texts.join()).not.toMatch(/passwordHash|\$2[aby]\$|@test\.example|jwt|secret|privateKey|mongodb:/i);
  });
  it('the page can’t be framed or run other people’s scripts, and says nothing about the server', async () => {
    const { headers } = await t.api.get('/api/health');
    expect(headers['content-security-policy']).toMatch(/default-src 'self'.*script-src 'self'(;|$)/);
    expect(headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
    expect((await t.api.get('/api/matches').set('Origin', 'https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
  });
  it('a name is shown to everybody, so an abusive one is refused like a message', async () => {
    const signup = (name, i) => t.api.post('/api/auth/signup').send({ email: `named${i}@test.example`, password: 'secret123', name });
    for (const [i, name] of ['madarchod', 'Sh1t Head', 'fuuuuck you'].entries()) expect((await signup(name, `x${i}`)).body.error?.code, name).toBe('name_refused');
    for (const [i, name] of ['Asha', 'Zoë O’Neil', 'विराट', 'Dick Van Dyke', 'Niki Lauda', 'Randi Singh', 'Fan 1'].entries()) expect((await signup(name, `y${i}`)).status, name).toBe(201);
    expect(await User.countDocuments({ email: /^namedx/ })).toBe(0);
  });
});

describe('floods', () => {
  it('one person can’t fill the list of phones to notify', async () => {
    const sub = (i) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, keys: { p256dh: 'a', auth: 'b' } });
    const codes = [];
    for (let i = 0; i < 40; i += 1) codes.push((await t.api.post('/api/matches/demo/push').set(fan.auth).send(sub(i))).status);
    expect(codes.filter((c) => c === 201).length).toBeLessThanOrEqual(20);
    expect(codes.at(-1)).toBe(429);
    expect(await PushSubscription.countDocuments()).toBeLessThanOrEqual(20);
    expect(await ChatMessage.countDocuments({ text: 'fake' })).toBe(0);
  });
});
