// Shared by the load scripts: real server processes on a throwaway database, and fans that keep score of what reached them.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { startTestMongo } from '../../src/database/devMongo.js';

export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export async function until(f, ms = 60_000, what = f) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`gave up waiting for: ${what}`);
    await wait(20);
  }
}

/** Nearest-rank percentiles, so every figure is a time that was really measured. */
export function spread(times) {
  const s = [...times].sort((a, b) => a - b);
  const at = (p) => s[Math.max(0, Math.ceil(s.length * p) - 1)] ?? null;
  return { samples: s.length, median: at(0.5), p95: at(0.95), p99: at(0.99), max: s.at(-1) ?? null };
}

export const ADMIN = { email: 'admin@load.example', password: 'load-admin-pass' };
const SERVER = fileURLToPath(new URL('../../dist/server.js', import.meta.url));

/** Real `node dist/server.js` processes sharing one throwaway MongoDB. */
export async function startCluster({ ports, env = {} }) {
  if (!existsSync(SERVER)) throw new Error('Run "npm run build" first.');
  const mongo = await startTestMongo();
  const uri = mongo.getUri().replace('/?', '/load?');
  await mongoose.connect(uri);
  const { db } = mongoose.connection;
  const servers = [];
  const cluster = {
    db, servers, uri,
    base: (i = 0) => `http://127.0.0.1:${ports[i]}`,
    seq: async (id = 'demo') => (await db.collection('matches').findOne({ _id: id }, { projection: { seq: 1 } }))?.seq ?? 0,
    /** Starts a process without waiting for it to answer: a worker never does. */
    async spawn(i, more = {}) {
      const child = spawn(process.execPath, [SERVER], {
        env: {
          ...process.env, NODE_ENV: 'production', JWT_SECRET: 'load-test-only-'.repeat(4), PORT: String(ports[i]), MONGODB_URI: uri, COMMUNITY_MONGODB_URI: uri.replace('/load?', '/load_community?'),
          LOG_LEVEL: 'warn', AI_PROVIDER: 'none', GEMINI_API_KEY: '', REDIS_URL: '', ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, ...env, ...more,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      const s = { child, log: [] };
      child.stdout.on('data', (d) => s.log.push(...d.toString().split('\n').filter(Boolean)));
      servers[i] = s;
      return s;
    },
    async boot(i, more = {}) {
      const s = await cluster.spawn(i, more);
      const { child } = s;
      await until(() => fetch(`${cluster.base(i)}/api/health`).then((r) => r.ok, () => child.exitCode !== null), 60_000, `server ${i} to start`);
      if (child.exitCode !== null) throw new Error(`server ${i} stopped: ${s.log.slice(-3).join(' ')}`);
      return s;
    },
    async kill(i) { const { child } = servers[i]; child.kill('SIGKILL'); await once(child, 'exit'); },
    async stop() {
      servers.forEach((s) => s.child.kill('SIGKILL'));
      await mongoose.disconnect();
      await mongo.stop();
    },
  };
  return cluster;
}

export async function call(base, method, path, { body, token } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
export const login = async (base, who) => (await call(base, 'POST', '/auth/login', { body: who })).body.token;
export async function signup(base, n) {
  const r = await call(base, 'POST', '/auth/signup', { body: { email: `fan${n}-${Math.random().toString(36).slice(2, 8)}@load.example`, password: 'load-fan-pass', name: `Fan ${n}` } });
  return { token: r.body.token, id: r.body.user.id };
}

/** Memory in MB and processor seconds used so far, as the system reports them. */
export async function usage(pid) {
  if (process.platform !== 'win32') {
    const { stdout } = await promisify(execFile)('ps', ['-o', 'rss=,cputimes=', '-p', String(pid)]);
    const [rss, cpu] = stdout.trim().split(/\s+/).map(Number);
    return { mb: Math.round(rss / 1000), cpu };
  }
  const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${pid}; "$($p.WorkingSet64) $($p.CPU)"`]);
  const [rss, cpu] = stdout.trim().split(' ').map(Number);
  return { mb: Math.round(rss / 1e6), cpu };
}

/**
 * One viewer. It reconnects the way the page does: with the last number it has.
 * `late` holds, for each ball that arrived live, the time from the moment the server
 * created the ball to the moment this viewer had it. Replayed balls are old by nature,
 * so they count towards completeness but not towards speed.
 */
export class Fan {
  constructor(base, { matchId = 'demo', since } = {}) {
    Object.assign(this, { base, matchId, last: since ?? null, first: since ?? null });
    this.got = new Map(); this.late = []; this.repeats = 0; this.jumps = []; this.lost = 0; this.opened = 0; this.errors = 0;
    this.replayed = 0; this.other = []; this.returns = [];
  }

  open() {
    const q = this.last === null ? '' : `&since=${this.last}`;
    const ws = new WebSocket(`${this.base.replace(/^http/, 'ws')}/ws?matchId=${this.matchId}${q}`);
    this.ws = ws;
    this.leaving = false;
    const began = Date.now();
    ws.on('error', () => { this.errors += 1; });
    ws.on('close', () => { if (!this.leaving && ws === this.ws) this.lost += 1; });
    ws.on('message', (raw) => {
      if (ws !== this.ws) return;
      const now = Date.now();
      const m = JSON.parse(raw);
      if (m.type === 'welcome') {
        this.liveFrom = m.lastSeq;
        this.opened += 1;
        this.last ??= m.lastSeq;
        this.first ??= m.lastSeq;
        this.returning = this.opened > 1 ? { began, to: m.lastSeq } : null;
      } else if (m.type === 'ball') {
        if (this.got.has(m.seq)) this.repeats += 1;
        else if (m.seq !== this.last + 1) this.jumps.push([this.last, m.seq]);
        this.got.set(m.seq, now);
        this.last = Math.max(this.last, m.seq);
        if (m.seq > this.liveFrom) this.late.push(now - m.ts); else this.replayed += 1;
      } else this.other.push({ ...m, at: now });
      if (this.returning && this.last >= this.returning.to) { this.returns.push(now - this.returning.began); this.returning = null; }
    });
    return new Promise((r) => { ws.once('open', () => r(true)); ws.once('close', () => r(false)); });
  }

  drop() { this.leaving = true; this.ws.terminate(); }

  /** Balls this viewer should have by now and doesn't. */
  missing(end) { let n = 0; for (let s = this.first + 1; s <= end; s += 1) if (!this.got.has(s)) n += 1; return n; }
}

export const tally = (fans, end) => ({
  viewers: fans.length,
  missing: fans.reduce((n, f) => n + f.missing(end), 0),
  duplicates: fans.reduce((n, f) => n + f.repeats, 0),
  outOfOrder: fans.reduce((n, f) => n + f.jumps.length, 0),
  unexpectedDisconnects: fans.reduce((n, f) => n + f.lost, 0),
});
export const clean = (t) => !t.missing && !t.duplicates && !t.outOfOrder;
