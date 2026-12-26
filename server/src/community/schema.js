import { z } from 'zod';
import { SETTINGS as S } from '../../../shared/community/settings.js';

const words = (max, what) => z.string().trim().transform((s) => s.replace(/\s+/g, ' ')).pipe(z.string().max(max, `must be at most ${max} characters`)).refine((s) => !/[\p{Cc}<>]/u.test(s), `${what} can’t use < or >`);
const need = (max, what) => words(max, what).refine((s) => s.length > 0, 'is required');
const id = z.string().regex(/^[a-z0-9]{1,16}$/, 'is not a valid id');
const whole = (min, max) => z.number({ error: 'must be a whole number' }).int('must be a whole number').min(min, `must be ${min} or more`).max(max, `must be ${max} or less`);

const player = z.strictObject({ id, name: need(S.text.player, 'A name'), hand: z.enum(['right', 'left']).default('right'), keeper: z.boolean().default(false) });
const team = z.strictObject({ name: need(S.text.team, 'A team name'), players: z.array(player).max(S.players.max, `can have ${S.players.max} players at most`) });
const rules = z.strictObject({
  freeHit: z.boolean(), maxOvers: whole(1, S.overs.max).nullable(), consecutive: z.boolean(), lastAlone: z.boolean(),
  retireAt: whole(1, 500).nullable(), retiredReturn: z.boolean(), wickets: whole(1, S.players.max).nullable(), replacements: z.boolean(),
}).partial();

export const matchBody = z.strictObject({
  name: need(S.text.name, 'A name'),
  description: words(S.text.description, 'A description'),
  city: words(S.text.place, 'A city'),
  ground: words(S.text.place, 'A ground'),
  startsAt: z.iso.datetime({ offset: true }).nullable(),
  visibility: z.enum(['public', 'private']),
  overs: whole(S.overs.min, S.overs.max),
  rules,
  wheel: z.boolean(),
  toss: z.strictObject({ winner: z.enum(['a', 'b']), chose: z.enum(['bat', 'bowl']) }).nullable(),
  teams: z.tuple([team, team]),
  you: z.strictObject({ plays: z.boolean(), playerId: id.nullable().default(null) }),
}).partial();
export const newMatch = matchBody.required({ name: true });

const by = z.array(z.union([z.literal('sub'), id])).max(4).default([]);
const next = z.union([z.literal('none'), id]).nullable().optional();
const flag = z.boolean().optional();
const wicket = z.strictObject({
  type: z.enum(['bowled', 'caught', 'lbw', 'stumped', 'hit wicket', 'hit twice', 'run out', 'obstructing']),
  out: id, by, end: z.enum(['striker', 'bowler']).optional(), prevented: flag, faces: z.enum(['new', 'other']).optional(),
});
const shapes = {
  start: { openers: z.tuple([id, id]), bowler: id, bats: z.enum(['a', 'b']).optional() },
  ball: {
    kind: z.enum(['valid', 'wide', 'noball', 'dead']), striker: id, other: id.nullable().optional(), bowler: id,
    off: z.enum(['bat', 'body', 'none']).nullable().optional(), ran: whole(0, 20).optional(), short: whole(0, 20).optional(),
    boundary: z.union([z.literal(0), z.literal(4), z.literal(6)]).optional(), overthrow: flag, crossed: flag, deliberate: flag, noStroke: flag,
    wicket: wicket.nullable().optional(), next, faces: id.optional(), agreed: flag,
  },
  out: { how: z.enum(['run out', 'timed out', 'retired hurt', 'retired out']), player: id, by, next, agreed: flag },
  batter: { player: z.union([z.literal('none'), id]), agreed: flag },
  bowler: { player: id },
  swap: {},
  over: { how: z.enum(['end', 'carry']) },
  penalty: { to: z.enum(['a', 'b']), runs: z.literal(5).default(5), reason: words(80, 'A reason').default('') },
  endInnings: { reason: z.enum(['declared', 'all out']) },
  replace: { out: id, in: z.strictObject({ id, name: need(S.text.player, 'A name'), hand: z.enum(['right', 'left']).default('right') }) },
  pause: { on: z.boolean() },
  shot: { ball: whole(1, 100_000), touch: z.enum(['hit', 'missed', 'left']), angle: whole(-180, 180).nullable().default(null), sector: whole(0, 7).nullable().default(null), distance: z.number().min(0).max(1).nullable().default(null) },
  finish: { how: z.enum(['abandoned', 'no result']) },
};
const plain = Object.entries(shapes).map(([type, shape]) => z.strictObject({ type: z.literal(type), ...shape }));
const change = z.strictObject({ target: whole(1, 100_000), event: z.discriminatedUnion('type', plain).nullable() });
const revise = z.strictObject({ type: z.literal('revise'), changes: z.array(change).max(20), swap: z.strictObject({ from: whole(1, 100_000), a: id, b: id }).optional() });
const anyEvent = z.discriminatedUnion('type', [...plain, revise]);

export const eventsBody = z.strictObject({
  base: whole(0, 100_000),
  events: z.array(z.strictObject({ id: z.string().regex(/^[\w-]{8,40}$/, 'is not a valid id'), event: anyEvent })).min(1).max(20),
});
export const inviteBody = z.strictObject({ role: z.enum(['scorer', 'player', 'viewer']), playerId: id.optional() })
  .refine((i) => (i.role === 'player') === Boolean(i.playerId), 'choose the player this link is for');
export const secretBody = z.strictObject({ secret: z.string().min(20).max(80) });
export const reportBody = z.strictObject({ reason: need(200, 'A reason') });
export const listQuery = z.object({
  status: z.enum(['upcoming', 'live', 'completed']).optional(),
  q: z.string().trim().max(60).default(''), city: z.string().trim().max(40).default(''), ground: z.string().trim().max(40).default(''),
  after: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(30).default(12),
});
export const askBody = z.strictObject({ question: z.string().trim().min(2, 'ask a question first').max(300, 'must be at most 300 characters') });
