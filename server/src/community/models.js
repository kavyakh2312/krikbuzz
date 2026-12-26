import mongoose from 'mongoose';

const { Schema } = mongoose;
const Mixed = Schema.Types.Mixed;
const opts = { versionKey: false, minimize: false };

// `seq` and `card` are copies for lists and for spotting news. The event list is the truth.
const match = new Schema({
  _id: String,
  ownerId: { type: String, required: true },
  owner: { type: Mixed, default: {} }, // { plays, playerId }
  name: { type: String, required: true },
  description: { type: String, default: '' },
  city: { type: String, default: '' },
  ground: { type: String, default: '' },
  startsAt: { type: Date, default: null },
  visibility: { type: String, enum: ['public', 'private', null], default: null },
  hidden: { type: Boolean, default: false }, // by a site admin, after a report
  status: { type: String, enum: ['draft', 'upcoming', 'live', 'completed'], default: 'draft' },
  overs: { type: Number, default: null },
  rules: { type: Mixed, default: {} },
  wheel: { type: Boolean, default: true },
  // null until it is settled, then { status: 'tossed' | 'done' | 'skipped', side?, at?, winner?, chose? }.
  // `side` is what the coin showed. It is written once and never changes.
  toss: { type: Mixed, default: null },
  teams: { type: Mixed, required: true },
  members: { type: [Mixed], default: [] }, // { id, userId, name, roles, playerId, at }
  scoringBy: { type: String, default: null },
  seq: { type: Number, default: 0 },
  card: { type: Mixed, default: null },
  words: { type: [String], default: [] },
  cityKey: { type: String, default: '' },
  groundKey: { type: String, default: '' },
  lastAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  sortAt: { type: Date, default: null },
}, { ...opts, timestamps: true });
match.index({ visibility: 1, hidden: 1, status: 1, sortAt: -1, _id: 1 });
match.index({ words: 1 });
match.index({ cityKey: 1, groundKey: 1 });
match.index({ ownerId: 1, createdAt: -1 });
match.index({ 'members.userId': 1 });
match.index({ status: 1, lastAt: 1 });

const event = new Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true, min: 1 },
  id: { type: String, required: true }, // made on the phone, so a repeat is recognised
  by: { type: String, required: true },
  at: { type: Number, required: true },
  type: { type: String, required: true },
  data: { type: Mixed, required: true },
}, opts);
event.index({ matchId: 1, seq: 1 }, { unique: true });
event.index({ matchId: 1, id: 1 }, { unique: true });

// The secret in a link is never stored, only its hash.
const invite = new Schema({
  _id: String,
  matchId: { type: String, required: true, index: true },
  role: { type: String, enum: ['scorer', 'player', 'viewer'], required: true },
  playerId: { type: String, default: null },
  hash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, default: null },
  usedAt: { type: Date, default: null },
  off: { type: Boolean, default: false },
}, { ...opts, timestamps: true });

const report = new Schema({
  matchId: { type: String, required: true },
  by: { type: String, required: true },
  reason: { type: String, default: '' },
  state: { type: String, enum: ['open', 'hidden', 'kept'], default: 'open' },
}, { ...opts, timestamps: true });
report.index({ matchId: 1, by: 1 }, { unique: true });
report.index({ state: 1, createdAt: -1 });

// An AI line for a ball. `seen` is how much of the list it was written from: a later correction retires it.
const line = new Schema({
  matchId: { type: String, required: true },
  ball: { type: Number, required: true },
  seen: { type: Number, required: true },
  text: { type: String, required: true },
}, opts);
line.index({ matchId: 1, ball: 1 }, { unique: true });

/** On a connection of its own, so the main models and database never meet these. */
export function communityModels(connection) {
  return {
    Match: connection.model('CommunityMatch', match, 'matches'),
    Event: connection.model('CommunityEvent', event, 'events'),
    Invite: connection.model('CommunityInvite', invite, 'invites'),
    Report: connection.model('CommunityReport', report, 'reports'),
    Line: connection.model('CommunityLine', line, 'lines'),
  };
}
