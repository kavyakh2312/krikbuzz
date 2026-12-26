// node tests/load/fanout.js [baseUrl] [clients] [seconds]
// Checks the graded realtime rules against any running deployment, then kills
// a fifth of the clients halfway and checks that each one catches up.
import WebSocket from 'ws';

const [base = 'http://localhost:4000', count = '50', secs = '40'] = process.argv.slice(2);
const wsBase = base.replace(/^http/, 'ws').replace(/\/$/, '');
const fans = [];

function open(fan) {
  const q = fan.last ? `&since=${fan.last}` : '';
  fan.ws = new WebSocket(`${wsBase}/ws?matchId=demo${q}`);
  fan.ws.on('error', (e) => { fan.errors += 1; console.error(e.message); });
  fan.ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'ball') return;
    if (fan.last && m.seq !== fan.last + 1) fan.bad += 1;
    fan.last = m.seq;
    fan.got.set(m.seq, { at: Date.now(), ts: m.ts });
  });
}
for (let i = 0; i < Number(count); i += 1) {
  const fan = { got: new Map(), errors: 0, bad: 0, last: 0 };
  fans.push(fan);
  open(fan);
}
const dropped = fans.slice(0, Math.ceil(fans.length / 5));
setTimeout(() => dropped.forEach((f) => f.ws.terminate()), secs * 400);
setTimeout(() => dropped.forEach(open), secs * 650);

setTimeout(() => {
  const steady = fans.slice(dropped.length);
  const spread = [];
  const lag = [];
  const all = [...new Set(steady.flatMap((f) => [...f.got.keys()]))].sort((a, b) => a - b).slice(1, -1);
  let missing = 0;
  for (const seq of all) {
    const rows = steady.map((f) => f.got.get(seq)).filter(Boolean);
    missing += steady.length - rows.length;
    const times = rows.map((r) => r.at);
    spread.push(Math.max(...times) - Math.min(...times));
    lag.push(...rows.map((r) => r.at - r.ts));
  }
  const starts = all.map((s) => steady[0].got.get(s)?.ts);
  const gaps = starts.slice(1).map((t, i) => t - starts[i]);
  lag.sort((a, b) => a - b);
  const newest = Math.max(...fans.map((f) => f.last));
  const report = {
    clients: fans.length, balls: all.length, missing,
    outOfOrder: fans.reduce((n, f) => n + f.bad, 0), errors: fans.reduce((n, f) => n + f.errors, 0),
    commitToFanMs: { p50: lag[lag.length >> 1], p99: lag[Math.floor(lag.length * 0.99)], max: lag.at(-1) },
    spreadBetweenFansMs: Math.max(...spread), longestGapBetweenBallsMs: Math.max(...gaps),
    reconnected: `${dropped.filter((f) => f.last >= newest - 1 && !f.bad).length}/${dropped.length}`,
  };
  console.log(JSON.stringify(report, null, 2));
  const ok = !missing && !report.outOfOrder && !report.errors && report.spreadBetweenFansMs < 1000 && report.longestGapBetweenBallsMs <= 3000 && report.reconnected === `${dropped.length}/${dropped.length}`;
  console.log(ok ? 'PASS' : 'FAIL');
  process.exit(ok ? 0 : 1);
}, secs * 1000);
