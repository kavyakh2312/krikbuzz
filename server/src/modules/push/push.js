import * as webpush from 'web-push';
import { z } from 'zod';
import { PushSubscription, Setting } from '../../database/models.js';

// The server calls these URLs, so only real browser push services are accepted.
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];
export const subscriptionBody = z.object({
  endpoint: z.url().max(1000).refine((u) => {
    if (!URL.canParse(u)) return false;
    const { protocol, hostname, port } = new URL(u);
    return protocol === 'https:' && !port && HOSTS.some((h) => h.test(hostname));
  }, 'is not a browser push service'),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

const TTL_MS = 3 * 3_600_000; // the demo never ends, so alerts stop after three hours
const MIN_GAP_MS = 60_000;

export class PushService {
  constructor({ log, subject = 'https://krikbuzz.example', send = webpush.sendNotification }) {
    this.log = log;
    this.subject = subject; // contact URL push services require
    this.send = send;
    this.lastSent = new Map();
  }

  /** Keys are created once and shared through the database. */
  async init() {
    await Setting.updateOne({ _id: 'vapid' }, { $setOnInsert: { value: webpush.generateVAPIDKeys() } }, { upsert: true });
    this.keys = (await Setting.findById('vapid').lean()).value;
  }

  get publicKey() {
    return this.keys.publicKey;
  }

  async subscribe(matchId, subscription) {
    await PushSubscription.updateOne(
      { _id: subscription.endpoint },
      { $set: { matchId, subscription, expiresAt: new Date(Date.now() + TTL_MS) } },
      { upsert: true },
    );
  }

  async unsubscribe(endpoint) {
    await PushSubscription.deleteOne({ _id: endpoint });
  }

  async onBall(ball) {
    if (!ball.wicket || Date.now() - (this.lastSent.get(ball.matchId) ?? 0) < MIN_GAP_MS) return 0;
    this.lastSent.set(ball.matchId, Date.now());
    const subs = await PushSubscription.find({ matchId: ball.matchId, expiresAt: { $gt: new Date() } }).limit(5000).lean();
    const payload = JSON.stringify({
      title: `Wicket! ${ball.wicket.player} ${ball.wicket.runs} (${ball.wicket.balls})`,
      body: `${ball.wicket.text}. ${ball.score.team} ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs} overs.`,
      url: `/match/${ball.matchId}`,
    });
    const options = {
      TTL: 60, timeout: 5000,
      vapidDetails: { subject: this.subject, publicKey: this.keys.publicKey, privateKey: this.keys.privateKey },
    };
    await Promise.all(subs.map(({ subscription }) => this.send(subscription, payload, options).catch((err) => {
      if (err.statusCode === 404 || err.statusCode === 410) return this.unsubscribe(subscription.endpoint);
      return this.log?.warn({ status: err.statusCode }, 'push failed');
    })));
    return subs.length;
  }
}
