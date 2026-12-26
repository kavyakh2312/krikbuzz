import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

/**
 * Live event fan-out between modules, and between instances when Redis is set.
 * This is a fast path only. MongoDB is the source of truth: if a message is
 * lost here, the hub finds the missing ball in the log. After Redis has been away,
 * `resumed` says since when, so listeners can look up what they weren't told.
 */
export class Bus extends EventEmitter {
  constructor({ pub = null, sub = null, log, channel = 'kb:events' } = {}) {
    super();
    this.setMaxListeners(50);
    this.id = randomUUID();
    this.pub = pub;
    this.sub = sub;
    this.log = log;
    this.channel = channel;
    this.cutAt = sub ? Date.now() : null; // when we last lost the other instances, or null
  }

  async start() {
    if (!this.sub) return;
    this.sub.on('message', (_ch, raw) => {
      try {
        const { from, message } = JSON.parse(raw);
        if (from !== this.id) this.emit('message', message);
      } catch (err) {
        this.log?.warn({ err }, 'bad bus message');
      }
    });
    this.sub.on('close', () => { this.cutAt ??= Date.now(); });
    this.sub.on('ready', () => this.#listen()); // also when Redis was away as we started
    // A server must start without Redis, so this doesn't wait for it long.
    let timer;
    await Promise.race([this.#listen(), new Promise((r) => { timer = setTimeout(r, 2000); })]);
    clearTimeout(timer);
  }

  async #listen() {
    try {
      await this.sub.subscribe(this.channel);
    } catch (err) {
      this.log?.warn({ err: err.message }, 'not hearing the other instances; trying again when Redis is back');
      return;
    }
    const since = this.cutAt;
    this.cutAt = null;
    if (since) this.emit('resumed', since);
  }

  /** Never throws: a committed ball must not fail because Redis is down. */
  publish(message) {
    this.emit('message', message);
    this.pub?.publish(this.channel, JSON.stringify({ from: this.id, message }))
      .catch((err) => this.log?.warn({ err: err.message }, 'redis publish failed; other instances will catch up from the ball log'));
  }
}
