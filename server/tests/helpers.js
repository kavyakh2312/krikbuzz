import { randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { inject } from 'vitest';
import WebSocket from 'ws';
import { loadEnv } from '../src/config/env.js';
import { startRuntime } from '../src/runtime.js';

export const ADMIN = { email: 'admin@test.example', password: 'admin-test-pass' };

/** The real app on a random port with its own database. The simulator is off unless asked for. */
export async function boot({ env = {}, runner = false, ...rest } = {}) {
  const config = loadEnv({ NODE_ENV: 'test', PORT: '0', ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, MONGODB_URI: inject('mongoUri'), ...env });
  const rt = await startRuntime({ env: config, log: pino({ level: process.env.TEST_LOG ?? 'silent' }), dbName: `t_${randomUUID().slice(0, 8)}`, runner, ...rest });
  const api = request(rt.server);
  let n = 0;
  return {
    ...rt, rt, api,
    async fan(name = 'Fan') {
      n += 1;
      const r = await api.post('/api/auth/signup').send({ email: `fan${n}@test.example`, password: 'secret123', name });
      return { ...r.body, auth: { Authorization: `Bearer ${r.body.token}` } };
    },
    async admin() {
      const r = await api.post('/api/auth/login').send(ADMIN);
      return { ...r.body, auth: { Authorization: `Bearer ${r.body.token}` } };
    },
    async bowl(count, options) {
      const out = [];
      for (let i = 0; i < count; i += 1) out.push(await rt.matches.bowl('demo', options));
      return out;
    },
    ws: (query) => connect(`ws://127.0.0.1:${rt.port}/ws?${query}`),
  };
}

export function connect(url) {
  const ws = new WebSocket(url);
  const all = [];
  const client = {
    ws, all,
    get balls() { return all.filter((m) => m.type === 'ball'); },
    get seqs() { return client.balls.map((b) => b.seq); },
    opened: new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); }),
    closed: new Promise((resolve) => { ws.once('close', (code) => resolve(code)); }),
    close: () => ws.terminate(),
  };
  ws.on('message', (raw) => all.push({ ...JSON.parse(raw), receivedAt: Date.now() }));
  return client;
}

export async function until(check, timeout = 10_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${check}`);
    await new Promise((r) => { setTimeout(r, 15); });
  }
}

export const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
