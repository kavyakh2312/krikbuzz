// node tests/load/realtime.js [steady|reconnect|restart|slow|crowd|rush]... [--clients=50] [--seconds=60]   (after npm run build)
// The live feed, measured from outside: a real server process on a throwaway database, and viewers in this one.
// How it measures, and the results on record, are in docs/evaluation/load-tests.md.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ADMIN, call, clean, Fan, login, signup, spread, startCluster, tally, until, usage, wait } from './lib.js';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const COUNT = Number(flags.clients ?? 50);
const SECONDS = Number(flags.seconds ?? 60);
const LIMIT = 1000; // ms, from the assignment

const c = await startCluster({ ports: [Number(flags.port ?? 4210)] });
await c.boot(0);
const base = c.base();
const admin = await login(base, ADMIN);
const bowl = (balls) => call(base, 'POST', '/matches/demo/simulate', { token: admin, body: { balls } });
let refused = 0; // by the operating system, when many arrive in the same instant; the page tries again, so this does too
const enter = async (f) => { while (!(await f.open())) { refused += 1; f.lost = 0; await wait(250 + Math.random() * 250); } };
const crowd = async (n, options) => { const fans = Array.from({ length: n }, () => new Fan(base, options)); await Promise.all(fans.map(enter)); await until(() => fans.every((f) => f.opened), 60_000, 'every viewer to be welcomed'); return fans; };
/** Everyone has caught up with a ball that is already stored. */
const settle = async (fans) => { const end = await c.seq(); await until(() => fans.every((f) => f.last >= end), 60_000, 'everyone to catch up'); return end; };
const results = {};
const report = (name, ok, data) => { results[name] = ok; console.log(`\n${ok ? 'PASS' : 'FAIL'}  ${name}\n${JSON.stringify(data, null, 1).replace(/\n\s+/g, ' ')}`); };

const scenarios = {
  /** The assignment's own test: 50 viewers, the usual beat, people chatting, for a minute. */
  async steady() {
    const fans = await crowd(COUNT);
    const people = await Promise.all(Array.from({ length: 5 }, (_, i) => signup(base, i)));
    let n = 0;
    const said = new Map();
    const chat = setInterval(() => { const text = `Lovely over ${n}`; said.set(text, Date.now()); call(base, 'POST', '/matches/demo/chat', { token: people[n % 5].token, body: { text } }); n += 1; }, 1000);
    await wait(SECONDS * 1000);
    clearInterval(chat);
    const end = await settle(fans);
    await wait(500);
    const t = tally(fans, end);
    const late = fans.flatMap((f) => f.late);
    const chats = fans.flatMap((f) => f.other.filter((m) => m.type === 'chat' && said.has(m.message.text)));
    const arrivals = [...fans[0].got.values()];
    report('steady', clean(t) && !t.unexpectedDisconnects && Math.max(...late) < LIMIT && chats.length === said.size * fans.length, {
      seconds: SECONDS, balls: fans[0].got.size, ...t, ballToViewerMs: spread(late), overOneSecond: late.filter((x) => x >= LIMIT).length,
      chatToViewerMs: spread(chats.map((m) => m.at - said.get(m.message.text))), chatMissing: said.size * fans.length - chats.length,
      longestGapBetweenBallsMs: Math.max(...arrivals.slice(1).map((x, i) => x - arrivals[i])),
    });
    fans.forEach((f) => f.drop());
  },

  /** Each way of going away and coming back, first at the usual beat and then in the middle of bursts of balls. */
  async reconnect() {
    for (const busy of [false, true]) {
      const steady = await crowd(COUNT - 24);
      const away = await crowd(24);
      const from = await c.seq();
      let bursting = busy;
      const burst = (async () => { while (bursting) await bowl(30); })();
      const kinds = { 'gone for a moment': [50, 300], 'gone for a while': [6000, 9000], 'refreshed the page': null, 'on and off five times': 'flap' };
      const groups = Object.entries(kinds).map(([kind, how], i) => ({ kind, how, fans: away.slice(i * 6, i * 6 + 6) }));
      await Promise.all(groups.flatMap(({ how, fans }) => fans.map(async (f) => {
        await wait(Math.random() * 2000);
        for (let i = 0; i < (how === 'flap' ? 5 : 1); i += 1) {
          f.drop();
          if (how === null) { // a new page: the latest balls over HTTP, then the feed from the last of them
            const { balls } = (await call(base, 'GET', '/matches/demo/feed')).body;
            for (const b of balls) if (b.seq > f.first && !f.got.has(b.seq)) f.got.set(b.seq, Date.now());
            f.last = Math.max(f.last, balls.at(-1).seq);
          } else await wait(Array.isArray(how) ? how[0] + Math.random() * (how[1] - how[0]) : Math.random() * 700);
          await f.open();
        }
      })));
      await wait(busy ? 1500 : 5000);
      bursting = false;
      await burst;
      const end = await settle([...steady, ...away]);
      const t = tally([...steady, ...away], end);
      const back = away.filter((f) => f.last >= end && !f.missing(end) && !f.lost).length;
      report(busy ? 'reconnect while balls pour in' : 'reconnect', clean(t) && back === away.length && !t.unexpectedDisconnects, {
        balls: end - from, ...t, cameBackComplete: `${back} of ${away.length}`,
        ballsReplayed: Object.fromEntries(groups.map((g) => [g.kind, g.fans.reduce((n, f) => n + f.replayed, 0)])),
        openToCaughtUpMs: spread(away.flatMap((f) => f.returns)), ballToThoseWhoStayedMs: spread(steady.flatMap((f) => f.late)),
      });
      [...steady, ...away].forEach((f) => f.drop());
    }
  },

  /** The server is killed without warning, three times, and everyone comes back on their own. */
  async restart() {
    const fans = await crowd(COUNT);
    const downs = [];
    for (let i = 0; i < 3; i += 1) {
      await wait(4000 + Math.random() * 2000);
      fans.forEach((f) => { f.leaving = true; });
      const t = Date.now();
      await c.kill(0);
      const up = c.boot(0);
      await Promise.all(fans.map(async (f) => { // like the page: half a second, then longer each time, with some chance in it
        for (let tries = 0; ; tries += 1) {
          await wait(Math.min(15_000, 500 * 2 ** tries) * (0.5 + Math.random() / 2));
          if (await f.open()) return;
        }
      }));
      await up;
      await until(() => fans.every((f) => f.opened === i + 2), 30_000, 'everyone to be welcomed back');
      downs.push(Date.now() - t);
    }
    await wait(4000);
    const end = await settle(fans);
    const { unexpectedDisconnects: refusedWhileDown, ...t } = tally(fans, end);
    report('restart', clean(t), { kills: 3, ...t, refusedWhileDown, killToEveryoneBackMs: downs, openToCaughtUpMs: spread(fans.flatMap((f) => f.returns)) });
    fans.forEach((f) => f.drop());
  },

  /** Three viewers stop reading. Nobody else may notice, and the three must lose nothing once they return. */
  async slow() {
    const { pid } = c.servers[0].child;
    const fans = await crowd(COUNT - 3);
    const stuck = await crowd(3);
    await bowl(5);
    const before = await usage(pid);
    stuck.forEach((f) => { f.leaving = true; f.ws._socket.pause(); });
    const cut = Array(3).fill(null);
    stuck.forEach((f, i) => f.ws._socket.once('close', () => { cut[i] = Date.now(); }));
    const from = await c.seq();
    const began = Date.now();
    fans.forEach((f) => { f.late = []; });
    let bursting = true;
    const bursts = [1, 2, 3].map(async () => { while (bursting) await bowl(30); });
    let peak = before.mb;
    const viewers = async () => (await call(base, 'GET', '/admin/status', { token: admin })).body.viewers;
    let cutAfter = null;
    while (Date.now() - began < 90_000) { peak = Math.max(peak, (await usage(pid)).mb); if (await viewers() <= fans.length) { cutAfter = Date.now() - began; break; } }
    const atCut = await c.seq();
    bursting = false;
    await Promise.all(bursts);
    const mid = await settle(fans);
    const late = spread(fans.flatMap((f) => f.late));
    stuck.forEach((f) => { f.ws.terminate(); f.open(); });
    const end = await settle([...fans, ...stuck]);
    const t = tally([...fans, ...stuck], end);
    report('slow viewers', clean(t) && cutAfter !== null && late.max < LIMIT && !t.unexpectedDisconnects, {
      ballsBowled: mid - from, stoppedReading: 3, serverLetThemGoAfterMs: cutAfter, ballsBehindByThen: atCut - from, ballToTheOthersMs: late, ...t,
      serverMemoryMb: { before: before.mb, peak }, replayedOnReturn: stuck.map((f) => f.replayed),
    });
    [...fans, ...stuck].forEach((f) => f.drop());
  },

  /** What one process carries on this machine. The viewers share the processor with it, so real limits are no lower. */
  async crowd() {
    const { pid } = c.servers[0].child;
    const rows = [];
    for (const n of (flags.sizes ?? '50,500,2000').split(',').map(Number)) {
      await wait(3000);
      const fans = [];
      refused = 0;
      const joining = Date.now();
      while (fans.length < n) fans.push(...await crowd(Math.min(250, n - fans.length)));
      const joinedPerSecond = Math.round(n / ((Date.now() - joining) / 1000));
      await wait(3000);
      const a = await usage(pid);
      const t0 = Date.now();
      fans.forEach((f) => { f.late = []; });
      await wait(SECONDS * 1000);
      const b = await usage(pid);
      const secs = (Date.now() - t0) / 1000;
      const end = await settle(fans);
      const t = tally(fans, end);
      rows.push({ ...t, joinedPerSecond, refusedAtFirst: refused, ballToViewerMs: spread(fans.flatMap((f) => f.late)), serverMemoryMb: b.mb, processorPercentOfOneCore: Math.round(((b.cpu - a.cpu) / secs) * 100) });
      console.log(JSON.stringify(rows.at(-1)));
      fans.forEach((f) => f.drop());
    }
    const [least, most] = [rows[0], rows.at(-1)];
    report('crowd', rows.every((r) => clean(r) && !r.unexpectedDisconnects && r.ballToViewerMs.max < LIMIT), {
      sizes: rows.map((r) => r.viewers), memoryPerViewerKb: Math.round(((most.serverMemoryMb - least.serverMemoryMb) * 1000) / Math.max(1, most.viewers - least.viewers)),
    });
  },

  /** Everybody arrives at once: accounts and logins by the hundred, sent by another process, while the usual viewers watch. */
  async rush() {
    const fans = await crowd(COUNT);
    await wait(5000);
    const rows = [{ what: 'nothing else', ballToViewerMs: spread(fans.flatMap((f) => f.late)) }];
    for (const [what, path, n, status] of [['100 sign-ups at once', 'signup', 100, 201], ['200 wrong logins at once', 'login', 200, 401]]) {
      fans.forEach((f) => { f.late = []; });
      const code = `const t=Date.now();const r=await Promise.all(Array.from({length:${n}},(_,i)=>fetch('${base}/api/auth/${path}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'rush'+i+'@load.example',password:'rush-pass'+('${path}'==='login'),name:'Rush '+i})}).then((x)=>x.status,()=>0)));console.log(JSON.stringify({asExpected:r.filter((x)=>x===${status}).length,allDoneMs:Date.now()-t}))`;
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      await once(child, 'close');
      await wait(2500); // the balls bowled meanwhile, and one more
      rows.push({ what, ...JSON.parse(out), ballToViewerMs: spread(fans.flatMap((f) => f.late)) });
    }
    const t = tally(fans, await settle(fans));
    report('rush', clean(t) && !t.unexpectedDisconnects && rows.every((r) => r.ballToViewerMs.max < LIMIT) && rows[1].asExpected === 100 && rows[2].asExpected === 200, { ...t, rows });
    fans.forEach((f) => f.drop());
  },
};

try {
  for (const name of names.length ? names : Object.keys(scenarios)) await scenarios[name]();
} finally { await c.stop(); }
const failed = Object.entries(results).filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `\nFAILED: ${failed.join(', ')}` : `\nAll ${Object.keys(results).length} passed`);
process.exit(failed.length ? 1 : 0);
