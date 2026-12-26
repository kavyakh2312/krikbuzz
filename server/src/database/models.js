import mongoose from 'mongoose';

const { Schema } = mongoose;
const Mixed = Schema.Types.Mixed;
const opts = { versionKey: false, minimize: false };

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan', required: true },
  status: { type: String, enum: ['active', 'disabled'], default: 'active', required: true },
}, { ...opts, timestamps: true });

// The authoritative snapshot. `seq` is both the sequence watermark and the
// compare-and-set version: only one writer can move it from N to N+1. `bowler` is
// the simulator in charge and `beatAt` is when, by MongoDB's clock, a ball last landed.
// Balls up to `cleared.upTo` are deleted, or about to be (see cleanup.js).
const matchSchema = new Schema({
  _id: String,
  title: { type: String, required: true },
  venue: String,
  seq: { type: Number, required: true, default: 0 },
  state: { type: Mixed, required: true },
  bowler: String,
  beatAt: Date,
  cleared: { upTo: Number, at: Date },
}, { ...opts, timestamps: true });

// Immutable event log, and the outbox: anything here is published or recoverable.
// `delivery` is the engine's input, kept so another process can finish this ball.
const ballSchema = new Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true, min: 1 },
  loop: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  ts: { type: Number, required: true },
  data: { type: Mixed, required: true },
  delivery: Mixed,
}, opts);
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, loop: 1, seq: 1 });

// Written before the match moves past the ball that ended the over, so
// prediction scoring always has a durable trigger.
const overResultSchema = new Schema({
  matchId: { type: String, required: true },
  loop: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  seq: { type: Number, required: true },
  runs: { type: Number, required: true },
  wickets: { type: Number, required: true },
  inningsEnd: { type: Boolean, required: true },
  matchEnd: { type: Boolean, required: true },
  settled: { type: Boolean, default: false },
}, opts);
overResultSchema.index({ matchId: 1, loop: 1, innings: 1, over: 1 }, { unique: true });
overResultSchema.index({ settled: 1, matchId: 1 });

const predictionSchema = new Schema({
  matchId: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  loop: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
  status: { type: String, enum: ['pending', 'scored', 'void'], default: 'pending' },
  runs: { type: Number, default: null },
  points: { type: Number, default: null },
}, { ...opts, timestamps: true });
predictionSchema.index({ matchId: 1, loop: 1, innings: 1, over: 1, userId: 1 }, { unique: true });
predictionSchema.index({ matchId: 1, loop: 1, status: 1, innings: 1, over: 1 });
predictionSchema.index({ userId: 1, matchId: 1, createdAt: -1 });

const leaderboardSchema = new Schema({
  matchId: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  points: { type: Number, default: 0 },
  exact: { type: Number, default: 0 },
  scored: { type: Number, default: 0 },
  lastPointsAt: { type: Number, default: 0 },
}, opts);
leaderboardSchema.index({ matchId: 1, userId: 1 }, { unique: true });
leaderboardSchema.index({ matchId: 1, points: -1, exact: -1, lastPointsAt: 1, _id: 1 });

const chatSchema = new Schema({
  matchId: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  text: { type: String, required: true, maxlength: 280 },
  status: { type: String, enum: ['approved', 'blocked'], required: true },
  moderatedBy: { type: String, enum: ['ai', 'filter'], required: true },
  reason: String,
}, { ...opts, timestamps: { createdAt: true, updatedAt: false } });
chatSchema.index({ matchId: 1, status: 1, _id: -1 });

const commentarySchema = new Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true },
  text: { type: String, required: true },
  source: { type: String, enum: ['ai', 'auto'], required: true },
}, opts);
commentarySchema.index({ matchId: 1, seq: 1 }, { unique: true });

// The final card of each innings, frozen before the match moves past its last ball.
const inningsRecordSchema = new Schema({
  matchId: { type: String, required: true },
  loop: { type: Number, required: true },
  innings: { type: Number, required: true },
  seq: { type: Number, required: true },
  card: { type: Mixed, required: true },
  result: { type: Mixed, default: null },
  summary: { type: Mixed, default: null },
}, opts);
inningsRecordSchema.index({ matchId: 1, loop: 1, innings: 1 }, { unique: true });
inningsRecordSchema.index({ matchId: 1, seq: -1 });

const settingSchema = new Schema({ _id: String, value: Mixed }, opts);

const pushSchema = new Schema({
  _id: String, // the endpoint URL
  matchId: { type: String, required: true, index: true },
  subscription: { type: Mixed, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, opts);

const model = (name, schema) => mongoose.models[name] ?? mongoose.model(name, schema);

export const User = model('User', userSchema);
export const Match = model('Match', matchSchema);
export const Ball = model('Ball', ballSchema);
export const OverResult = model('OverResult', overResultSchema);
export const Prediction = model('Prediction', predictionSchema);
export const LeaderboardEntry = model('LeaderboardEntry', leaderboardSchema);
export const ChatMessage = model('ChatMessage', chatSchema);
export const Commentary = model('Commentary', commentarySchema);
export const InningsRecord = model('InningsRecord', inningsRecordSchema);
export const Setting = model('Setting', settingSchema);
export const PushSubscription = model('PushSubscription', pushSchema);

export async function connectDb(uri, dbName) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10_000, maxPoolSize: 30 });
  // Collections and unique indexes must exist before the first transaction.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}
