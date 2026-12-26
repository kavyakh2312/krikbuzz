import net from 'node:net';
import RedisMock from 'ioredis-mock';

/**
 * NOT Redis. It speaks the part of its protocol this app uses, over real sockets, so the app's
 * own Redis client connects, loses it and finds it again as it would with the real thing.
 * Channels are kept here. Scripts run in ioredis-mock, one at a time as in Redis.
 */
export class RedisStandIn {
  constructor() {
    this.sockets = new Map(); // socket -> the channels it listens to
    this.data = new RedisMock({ host: `stand-in-${Math.random()}` });
    this.silent = false; // connected, but never answers
    this.published = 0;
  }

  get url() { return `redis://127.0.0.1:${this.port}`; }

  async start() {
    this.server = net.createServer((socket) => this.#accept(socket));
    await new Promise((resolve, reject) => { this.server.once('error', reject); this.server.listen(this.port ?? 0, '127.0.0.1', resolve); });
    this.port = this.server.address().port;
    return this;
  }

  /** Like pulling the plug: everyone is cut off, nobody can connect, and what it held is gone. */
  async stop() {
    const closed = new Promise((r) => { this.server.close(r); });
    for (const socket of this.sockets.keys()) socket.destroy();
    await closed;
    await this.data.flushall();
  }

  listeners(channel) { return [...this.sockets.values()].filter((channels) => channels.has(channel)).length; }

  #accept(socket) {
    this.sockets.set(socket, new Set());
    let waiting = Buffer.alloc(0);
    let turn = Promise.resolve();
    socket.on('error', () => {});
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('data', (chunk) => {
      waiting = Buffer.concat([waiting, chunk]);
      for (let c = command(waiting); c; c = command(waiting)) {
        const { args } = c;
        waiting = waiting.subarray(c.end);
        turn = turn.then(() => this.#answer(socket, args)).then((reply) => { if (!this.silent && !socket.destroyed) socket.write(reply); });
      }
    });
  }

  async #answer(socket, [name, ...args]) {
    const mine = this.sockets.get(socket) ?? new Set();
    switch (name.toUpperCase()) {
      case 'INFO': return bulk('redis_version:0.0.0-stand-in\r\nloading:0\r\n');
      case 'CLIENT': case 'SELECT': case 'QUIT': return '+OK\r\n';
      case 'PING': return '+PONG\r\n';
      case 'SUBSCRIBE': return args.map((ch) => { mine.add(ch); return `*3\r\n${bulk('subscribe')}${bulk(ch)}:${mine.size}\r\n`; }).join('');
      case 'UNSUBSCRIBE': return args.map((ch) => { mine.delete(ch); return `*3\r\n${bulk('unsubscribe')}${bulk(ch)}:${mine.size}\r\n`; }).join('');
      case 'PUBLISH': {
        if (this.silent) return '';
        this.published += 1;
        const to = [...this.sockets].filter(([, channels]) => channels.has(args[0]));
        for (const [s] of to) s.write(`*3\r\n${bulk('message')}${bulk(args[0])}${bulk(args[1])}`);
        return `:${to.length}\r\n`;
      }
      case 'EVAL':
        try {
          const out = await this.data.eval(args[0], Number(args[1]), ...args.slice(2));
          return typeof out === 'number' ? `:${out}\r\n` : bulk(String(out));
        } catch (err) { return `-ERR ${err.message.split('\n')[0]}\r\n`; }
      default: return `-ERR unknown command '${name}'\r\n`;
    }
  }
}

const bulk = (s) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;

/** The first whole command in the buffer, or null if more is still to come. */
function command(buffer) {
  let at = 0;
  const line = () => { const end = buffer.indexOf('\r\n', at); if (end < 0) return null; const s = buffer.toString('utf8', at, end); at = end + 2; return s; };
  const head = line();
  if (head === null) return null;
  const args = [];
  for (let i = Number(head.slice(1)); i > 0; i -= 1) {
    const size = line();
    if (size === null) return null;
    const end = at + Number(size.slice(1));
    if (buffer.length < end + 2) return null;
    args.push(buffer.toString('utf8', at, end));
    at = end + 2;
  }
  return { args, end: at };
}
