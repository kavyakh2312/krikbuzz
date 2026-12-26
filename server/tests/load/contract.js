// node tests/load/contract.js [baseUrl]
// Black-box check of the evaluator's contract against any running deployment.
// Creates two throwaway fan accounts there. Set ADMIN_EMAIL and ADMIN_PASSWORD
// in the environment to check simulate as well.
import WebSocket from 'ws';

const base = (process.argv[2] ?? 'http://localhost:4000').replace(/\/$/, '');
const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${ok && !detail ? '' : `  ${detail}`}`); };
const until = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await new Promise((r) => { setTimeout(r, 50); }); } return null; };

async function call(method, path, { body, token } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const M = '/matches/demo';
const contiguous = (seqs, from) => seqs.length > 0 && seqs.every((s, i) => s === from + i);
function socket(query) {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo${query}`);
  const out = { ws, seqs: [], at: [], events: [] };
  ws.on('error', (e) => console.log('socket error', e.message));
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'ball') { out.seqs.push(m.seq); out.at.push(Date.now()); } else out.events.push(m); });
  return out;
}

const up = await fetch(`${base}/api/health`).catch(() => null);
if (!up) {
  console.log(`NOT RUN: no server answers at ${base}. Start it first ("npm run build", then "npm start"), or give another address: npm run check:contract -- https://…`);
  process.exit(2);
}

// Health and auth
let r = await call('GET', '/health');
check('health is {"status":"ok"}', r.status === 200 && JSON.stringify(r.body) === '{"status":"ok"}');
const fan = { email: `check-${id}@fans.example`, password: `pw-${id}`, name: 'Contract Check' };
r = await call('POST', '/auth/signup', { body: { ...fan, role: 'admin' } });
check('signup returns token and user', r.status === 201 && r.body.token && r.body.user?.email === fan.email, String(r.status));
check('signup cannot make an admin', r.body.user?.role !== 'admin');
check('password never comes back', !/password|hash/i.test(JSON.stringify(r.body)));
check('same email again is refused', (await call('POST', '/auth/signup', { body: fan })).status === 409);
r = await call('POST', '/auth/login', { body: fan });
check('login returns token and user', r.status === 200 && r.body.token && r.body.user);
const { token } = r.body;
check('wrong password is 401', (await call('POST', '/auth/login', { body: { ...fan, password: 'wrong-one' } })).status === 401);

// Matches and the feed
r = await call('GET', '/matches');
check('demo is listed and live', r.body.matches?.some((m) => m.id === 'demo' && m.status === 'live'));
r = await call('GET', `${M}/balls?since=0`);
const all = r.body.balls.map((b) => b.seq);
// Balls older than KEEP_DAYS are deleted. The server says where its history starts, so a ball missing after that still fails.
const probe = socket('&since=0');
const { replayFrom } = (await until(() => probe.events.find((e) => e.type === 'welcome'), 10_000)) ?? {};
probe.ws.terminate();
check(`since=0 returns every ball from ${replayFrom ? `${replayFrom + 1}, the oldest one kept` : 1}`, contiguous(all, replayFrom + 1), `${all.length} balls`);
const mid = Math.floor((replayFrom + all.at(-1)) / 2); // always before the last ball, even when a new match has only one
r = await call('GET', `${M}/balls?since=${mid}`);
check('since=N starts at N+1', contiguous(r.body.balls.map((b) => b.seq), mid + 1));

// Realtime
const live = socket('');
const replay = socket('&since=0');
await until(() => live.seqs.length >= 4, 15_000);
const gaps = live.at.slice(1).map((t, i) => t - live.at[i]);
check('a ball at least every 3 seconds', live.seqs.length >= 4 && Math.max(...gaps) <= 3000, `longest gap ${Math.max(...gaps)} ms`);
await until(() => replay.seqs.at(-1) >= live.seqs.at(-1), 60_000);
check('WebSocket since=0 replays all, then goes live, in order', contiguous(replay.seqs, replayFrom + 1) && replay.seqs.at(-1) >= live.seqs.at(-1), `${replay.seqs.length} balls`);
const last = live.seqs.at(-1);
live.ws.terminate();
await new Promise((ok) => { setTimeout(ok, 6000); });
const back = socket(`&since=${last}`);
await until(() => back.seqs.length >= 4, 12_000);
check('reconnecting with the last seq gets the missed balls first', contiguous(back.seqs, last + 1) && back.seqs.length >= 4, `missed while away: ${back.at.filter((t) => t - back.at[0] < 500).length}`);

// Admin
const sim = (t) => call('POST', `${M}/simulate`, { token: t, body: { balls: 1 } });
check('simulate without a token is 401', (await sim()).status === 401);
check('simulate as a fan is 403', (await sim(token)).status === 403);
let admin = null;
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  admin = (await call('POST', '/auth/login', { body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } })).body.token;
  r = await sim(admin);
  check('simulate as admin bowls a ball', r.status === 200 && r.body.balls?.length === 1, String(r.status));
} else console.log('skip  simulate as admin (ADMIN_EMAIL and ADMIN_PASSWORD not set)');

// Predictions
const predict = (body, t = token) => call('POST', `${M}/predictions`, { token: t, body });
const match = async () => (await call('GET', M)).body.match;
check('predicting without a token is 401', (await predict({ innings: 1, over: 1, bucket: '0-5' }, null)).status === 401);
check('a made-up bucket is 400', (await predict({ innings: 1, over: 1, bucket: '7-9' })).status === 400);
const target = await until(async () => (await match()).nextPrediction, 60_000);
r = await predict({ innings: target.innings, over: target.over, bucket: '6-10' });
check('the next over can be predicted', r.status === 201, String(r.status));
check('only once', (await predict({ innings: target.innings, over: target.over, bucket: '0-5' })).status === 409);
const now = back.events.length && (await match());
if (now.nextPrediction?.over > 1) check('an over that has started is locked', (await predict({ innings: now.innings, over: now.nextPrediction.over - 1, bucket: '0-5' })).status === 409);
const mine = async () => (await call('GET', `${M}/predictions/me`, { token })).body.predictions[0];
const scored = await until(async () => {
  if (admin) await sim(admin);
  const p = await mine();
  return p.status !== 'pending' && p;
}, 60_000);
const want = scored && { scored: scored.runs >= 6 && scored.runs <= 10 ? 10 : 3, void: null }[scored.status];
check('it is scored when the over ends', scored && scored.points === want, scored && `over went for ${scored.runs}: ${scored.points} points (${scored.status})`);
r = await call('GET', `${M}/leaderboard`, { token });
check('the leaderboard has the fan with those points', Array.isArray(r.body.leaderboard) && r.body.me?.points === (scored?.points ?? 0));

// Chat
const say = (text, t = token) => call('POST', `${M}/chat`, { token: t, body: { text } });
check('chat without a token is 401', (await say('hello', null)).status === 401);
const note = `What a match ${id}`;
check('a clean message is accepted', (await say(note)).status === 201);
const rude = 'you are a f u c k i n g idiot';
check('an abusive message is 422', (await say(rude)).status === 422);
check('Hinglish abuse is 422', (await say('tu ch.u.t.i.y.a hai')).status === 422);
await until(() => back.events.some((e) => JSON.stringify(e).includes(note)), 3000);
check('clean chat is broadcast, abuse never is', back.events.some((e) => JSON.stringify(e).includes(note)) && !back.events.some((e) => JSON.stringify(e).includes(rude)));
const other = (await call('POST', '/auth/signup', { body: { ...fan, email: `check2-${id}@fans.example` } })).body.token;
const codes = (await Promise.all(Array.from({ length: 8 }, (_, i) => say(`Good over number ${i + 1}`, other)))).map((x) => x.status);
check('five messages in ten seconds, then 429', codes.filter((c) => c === 201).length === 5 && codes.filter((c) => c === 429).length === 3, codes.join(' '));

// Ask
const ask = (question, t = token) => call('POST', `${M}/ask`, { token: t, body: { question } });
check('asking without a token is 401', (await ask('Who is the top scorer?', null)).status === 401);
r = await ask('What is the score?');
check('ask answers from match data', r.status === 200 && /\d/.test(r.body.answer), `"${r.body.answer}" worded by ${r.body.wordedBy}`);
r = await ask('How many runs did Virat Kohli score in the 2011 World Cup?');
check('ask refuses what the data does not hold', r.status === 200 && r.body.answered === false && !/\d/.test(r.body.answer), `"${r.body.answer}"`);

[replay, back].forEach((s) => s.ws.terminate());
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} of ${results.length} passed against ${base}`);
process.exit(failed ? 1 : 0);
