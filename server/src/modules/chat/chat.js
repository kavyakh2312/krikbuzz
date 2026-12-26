import { z } from 'zod';
import { ChatMessage } from '../../database/models.js';
import { canBeSeen, HttpError, parse } from '../../common/errors.js';
import { enforceLimit } from '../../common/rateLimit.js';

const body = z.object({ text: z.string().trim().min(1, 'write a message first').max(280, 'must be at most 280 characters').refine(canBeSeen, 'write a message first') });
const view = (m) => ({ id: String(m._id), userId: String(m.userId), name: m.name, text: m.text, at: m.createdAt });

/** What was said since a moment, oldest first, for an instance that couldn't hear the others. */
export async function chatSince(matchId, since) {
  return (await ChatMessage.find({ matchId, status: 'approved', createdAt: { $gte: since } }).sort({ _id: 1 }).limit(200).lean()).map(view);
}

export class ChatService {
  constructor({ bus, limiter, moderator }) {
    Object.assign(this, { bus, limiter, moderator });
  }

  /** Rate limit, then moderate, then store, then broadcast. Nothing skips a step. */
  async post(user, matchId, input) {
    const { text } = parse(body, input);
    await enforceLimit(this.limiter, `chat:${user._id}`, 5, 10_000, 'You can send 5 messages every 10 seconds.');
    const verdict = await this.moderator.check(text);
    const doc = await ChatMessage.create({
      matchId, userId: user._id, name: user.name, text,
      status: verdict.blocked ? 'blocked' : 'approved', moderatedBy: verdict.by, reason: verdict.reason ?? undefined,
    });
    if (verdict.blocked) throw new HttpError(422, 'message_blocked', 'That message was blocked for abusive language. Keep it about the cricket.');
    const message = view(doc);
    this.bus.publish({ type: 'chat', matchId, message });
    return message;
  }

  async history(matchId, limit = 50) {
    const rows = await ChatMessage.find({ matchId, status: 'approved' }).sort({ _id: -1 }).limit(limit).lean();
    return rows.reverse().map(view);
  }
}
