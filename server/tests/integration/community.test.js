import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from '../../../shared/community/engine.js';
import { boot, connect, until } from '../helpers.js';

let app;
let owner;
let friend;
let outsider;
const C = '/api/community';
const as = (who, method, path, body) => { const r = app.api[method](`${C}${path}`); if (who) r.set(who.auth); return body === undefined ? r : r.send(body); };
const squad = (id, n) => Array.from({ length: n }, (_, i) => ({ id: `${id}${i + 1}`, name: `${id === 'a' ? 'Asha' : 'Bilal'} ${i + 1}` }));
const body = (extra = {}, n = 2) => ({
  name: 'Sunday Cup', visibility: 'public', overs: 2, you: { plays: false }, toss: { winner: 'a', chose: 'bat' }, city: 'Pune',
  teams: [{ name: 'Street Kings', players: squad('a', n) }, { name: 'Park XI', players: squad('b', n) }], ...extra,
});
async function match(extra, n, who = owner) {
  const made = await as(who, 'post', '/matches', body(extra, n)).expect(201);
  const { id } = made.body.match;
  await as(who, 'post', `/matches/${id}/publish`, {}).expect(200);
  return id;
}
const send = (who, id, base, ...events) => as(who, 'post', `/matches/${id}/events`, { base, events: events.map((event) => ({ id: event.key ?? randomUUID(), event: (({ key, ...e }) => e)(event) })) });
/** A creator of their own for each part, because a person may only start so many. */
const newOwner = async () => { owner = await app.fan('Olivia'); };
const START = { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' };
const ball = (extra = {}) => ({ type: 'ball', kind: 'valid', striker: 'a1', other: 'a2', bowler: 'b1', ...extra });
const read = async (id, who = null) => { const r = await as(who, 'get', `/matches/${id}`).expect(200); return { ...r.body, state: build(r.body.match, r.body.events) }; };
const link = async (id, role, playerId) => (await as(owner, 'post', `/matches/${id}/invites`, { role, playerId }).expect(201)).body.invite;
const join = (who, secret) => as(who, 'post', '/invites/accept', { secret });
const live = (id, who, since = 0) => {
  const c = connect(`ws://127.0.0.1:${app.port}/ws/community`);
  c.opened.then(() => c.ws.send(JSON.stringify({ type: 'watch', matchId: id, since, token: who?.token })));
  return c;
};

beforeAll(async () => {
  app = await boot();
  expect(await app.community.ready).toBe(true);
  [owner, friend, outsider] = [await app.fan('Olivia'), await app.fan('Farhan'), await app.fan('Zed')];
});
afterAll(() => app.close());

describe('the main matches', () => {
  it('stay the only ones in the main list', async () => {
    await match();
    const r = await app.api.get('/api/matches').expect(200);
    expect(r.body.matches.map((m) => m.id)).toEqual(['demo', 'feature']);
    await app.api.get('/api/matches/nothing').expect(404);
  });
  it('keep their own live address, and other addresses are still refused', async () => {
    const c = app.ws('matchId=demo');
    await until(() => c.all.some((m) => m.type === 'welcome'));
    c.close();
    const bad = connect(`ws://127.0.0.1:${app.port}/ws/other`);
    await expect(bad.opened).rejects.toThrow(/404/);
  });
});

describe('setting up', () => {
  it('needs an account, and checks every field', async () => {
    await as(null, 'post', '/matches', body()).expect(401);
    for (const bad of [{ overs: 0 }, { overs: -1 }, { overs: 2.5 }, { overs: 101 }, { overs: '5' }, { name: '' }, { name: '<b>x</b>' }, { visibility: 'secret' }, { ownerId: 'x' }, { status: 'live' }]) {
      await as(owner, 'post', '/matches', body(bad)).expect(400);
    }
  });
  it('a draft is the creator’s alone until it is ready', async () => {
    const { body: { match: m } } = await as(owner, 'post', '/matches', { name: 'Draft one' }).expect(201);
    await as(friend, 'get', `/matches/${m.id}`).expect(404);
    const no = await as(owner, 'post', `/matches/${m.id}/publish`, {}).expect(409);
    expect(no.body.error.message).toMatch(/who can watch/);
    await as(owner, 'patch', `/matches/${m.id}`, { ...body(), you: undefined }).expect(200);
    expect((await as(owner, 'post', `/matches/${m.id}/publish`, {}).expect(409)).body.error.message).toMatch(/take part/);
    await as(owner, 'delete', `/matches/${m.id}`).expect(200);
    await as(owner, 'get', `/matches/${m.id}`).expect(404);
  });
  it('says which side is short', async () => {
    const teams = [{ name: 'Street Kings', players: squad('a', 3) }, { name: 'Park XI', players: squad('b', 2) }];
    const { body: { match: m } } = await as(owner, 'post', '/matches', body({ teams })).expect(201);
    expect((await as(owner, 'post', `/matches/${m.id}/publish`, {}).expect(409)).body.error.message).toBe('Park XI is 1 player short. Both teams need the same number.');
    await as(owner, 'delete', `/matches/${m.id}`);
  });
  it('takes real names and refuses abusive ones', async () => {
    const people = ['MC Sharma', 'Erik Lund', 'BC Roy'].map((name, i) => ({ id: `a${i}`, name }));
    const teams = [{ name: 'BC United', players: people }, { name: 'Park XI', players: squad('b', 3) }];
    const { body: { match: m } } = await as(owner, 'post', '/matches', body({ teams })).expect(201);
    for (const name of ['Sh1t Kings', 'fuuuck off']) await as(owner, 'patch', `/matches/${m.id}`, { name }).expect(422);
    await as(owner, 'delete', `/matches/${m.id}`);
  });
  it('nobody starts more than three at once, or makes more than ten a day', async () => {
    await newOwner();
    const ids = [];
    for (let i = 0; i < 4; i += 1) ids.push(await match());
    for (const id of ids.slice(0, 3)) await send(owner, id, 0, START).expect(200);
    expect((await send(owner, ids[3], 0, START).expect(409)).body.error.code).toBe('too_many_live');
    await send(owner, ids[0], 1, { type: 'finish', how: 'abandoned' }).expect(200);
    await send(owner, ids[3], 0, START).expect(200);
    for (let i = 4; i < 10; i += 1) await match();
    expect((await as(owner, 'post', '/matches', body()).expect(429)).body.error.code).toBe('too_many_matches');
  });
  it('twice the same name or team name is refused', async () => {
    await newOwner();
    const two = [{ id: 'a1', name: 'Asha' }, { id: 'a2', name: 'asha' }];
    await as(owner, 'post', '/matches', body({ teams: [{ name: 'X', players: two }, { name: 'Y', players: squad('b', 2) }] })).expect(400);
    await as(owner, 'post', '/matches', body({ teams: [{ name: 'X', players: [] }, { name: 'x', players: [] }] })).expect(400);
  });
});

describe('scoring', () => {
  beforeEach(newOwner);
  it('scores a whole match, and lists follow it', async () => {
    const id = await match({ overs: 1 });
    let r = await send(owner, id, 0, START, ball({ off: 'bat', ran: 1 }), ball({ striker: 'a2', other: 'a1', off: 'bat', boundary: 4 })).expect(200);
    expect(r.body).toMatchObject({ seq: 3 });
    r = await send(owner, id, 3, ball({ striker: 'a2', other: 'a1', wicket: { type: 'bowled', out: 'a2' } }), { type: 'start', openers: ['b1', 'b2'], bowler: 'a1' }).expect(200);
    const list = await as(null, 'get', '/matches?status=live');
    expect(list.body.matches.find((m) => m.id === id).card).toMatchObject({ target: 6, innings: [{ runs: 5, wickets: 1, ended: true }, { runs: 0 }] });
    await send(owner, id, 5, { ...ball({ striker: 'b1', other: 'b2', bowler: 'a1', off: 'bat', boundary: 6 }) }).expect(200);
    const { match: m, state } = await read(id);
    expect(m).toMatchObject({ status: 'completed', card: { result: { text: 'Park XI won by 1 wicket' } } });
    expect(state.result).toMatchObject({ kind: 'wickets', winner: 'b' });
  });
  it('the same ball sent twice counts once and gets the same answer', async () => {
    const id = await match();
    const e = ball({ key: 'ball-key-1', off: 'bat', ran: 2 });
    await send(owner, id, 0, START).expect(200);
    const one = await send(owner, id, 1, e).expect(200);
    const two = await send(owner, id, 1, e).expect(200);
    expect(two.body).toEqual(one.body);
    const both = await Promise.all([1, 2, 3].map(() => send(owner, id, 2, ball({ key: 'ball-key-2', off: 'bat', ran: 2 }))));
    expect(both.every((r) => r.status === 200 && r.body.accepted[0].seq === 3)).toBe(true);
    expect((await read(id)).state.innings[0].runs).toBe(4);
  });
  it('an out-of-date phone is told, and overwrites nothing', async () => {
    const id = await match();
    await send(owner, id, 0, START, ball()).expect(200);
    const r = await send(owner, id, 1, ball({ off: 'bat', ran: 1 })).expect(409);
    expect(r.body.error).toMatchObject({ code: 'out_of_date', seq: 2 });
    await send(owner, id, 9, ball()).expect(409);
    const racing = await Promise.all([1, 2, 3, 4].map((n) => send(owner, id, 2, ball({ off: 'bat', ran: n % 2 ? 2 : 0 }))));
    expect(racing.filter((x) => x.status === 200)).toHaveLength(1);
    expect(racing.filter((x) => x.status === 409)).toHaveLength(3);
  });
  it('stops at the first ball the rules refuse and keeps the ones before it', async () => {
    const id = await match();
    const r = await send(owner, id, 0, START, ball(), ball({ striker: 'b1' }), ball()).expect(200);
    expect(r.body).toMatchObject({ seq: 2, accepted: [{ seq: 1 }, { seq: 2 }], refused: { code: 'not_batting' } });
    expect((await send(owner, id, 2, ball({ kind: 'wide', off: 'bat' })).expect(422)).body.error.code).toBe('wide_was_hit');
    await send(owner, id, 2, { type: 'ball', kind: 'valid', runs: 400 }).expect(400); // totals can’t be sent
  });
  it('a correction rebuilds everything, keeps the old version and can be undone', async () => {
    const id = await match();
    await send(owner, id, 0, START, ball({ off: 'bat', boundary: 4 }), { type: 'shot', ball: 2, touch: 'hit', angle: 50, sector: 1, distance: 1 }).expect(200);
    await send(owner, id, 3, { type: 'revise', changes: [{ target: 2, event: ball({ off: 'bat', ran: 2 }) }] }).expect(200);
    const { state, events } = await read(id);
    expect(state.innings[0].runs).toBe(2);
    expect(state.feed.find((b) => b.seq === 2)).toMatchObject({ batRuns: 2, shot: { angle: 50 }, revised: 4 });
    expect(events[1]).toMatchObject({ boundary: 4 }); // still there
  });
  it('a correction that breaks a later ball is refused, naming it', async () => {
    const id = await match({}, 3);
    await send(owner, id, 0, START, ball({ next: 'a3', wicket: { type: 'bowled', out: 'a1' } }), ball({ striker: 'a3', off: 'bat', ran: 2 })).expect(200);
    const r = await send(owner, id, 3, { type: 'revise', changes: [{ target: 2, event: ball() }] }).expect(422);
    expect(r.body.refused).toMatchObject({ code: 'not_batting', seq: 3 });
    expect((await read(id)).state.innings[0].wickets).toBe(1);
  });
  it('teams, overs and toss are fixed once it starts, names are not', async () => {
    const id = await match();
    await send(owner, id, 0, START).expect(200);
    for (const change of [{ overs: 5 }, { toss: { winner: 'b', chose: 'bat' } }, { rules: { freeHit: true } }, { teams: body({}, 3).teams }]) expect((await as(owner, 'patch', `/matches/${id}`, change).expect(409)).body.error.code).toBe('match_started');
    const teams = body().teams;
    teams[0].players[0].name = 'Renamed';
    await as(owner, 'patch', `/matches/${id}`, { teams }).expect(200);
    expect((await read(id)).state.people.a1.name).toBe('Renamed');
    await as(owner, 'delete', `/matches/${id}`).expect(409);
  });
  it('carries on after the server stopped between the event and the match', async () => {
    const id = await match();
    await send(owner, id, 0, START, ball({ off: 'bat', ran: 2 })).expect(200);
    await app.community.service.models.Match.updateOne({ _id: id }, { $set: { seq: 1, card: null } });
    expect((await read(id)).match).toMatchObject({ seq: 2, card: { innings: [{ runs: 2 }] } });
  });
  it('a forgotten match ends without a winner, and its admin can reopen it', async () => {
    const id = await match();
    await send(owner, id, 0, START, ball()).expect(200);
    await app.community.service.models.Match.updateOne({ _id: id }, { $set: { lastAt: new Date(Date.now() - 13 * 3_600_000) } });
    expect(await app.community.service.closeForgotten()).toBe(1);
    expect((await read(id)).match).toMatchObject({ status: 'completed', card: { result: { kind: 'incomplete' } } });
    await send(owner, id, 3, { type: 'revise', changes: [{ target: 3, event: null }] }).expect(200);
    expect((await read(id)).match.status).toBe('live');
  });
  it('corrections close a day after the match', async () => {
    const id = await match();
    await send(owner, id, 0, START, { type: 'finish', how: 'abandoned' }).expect(200);
    await app.community.service.models.Match.updateOne({ _id: id }, { $set: { endedAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect((await send(owner, id, 2, { type: 'revise', changes: [{ target: 2, event: null }] }).expect(409)).body.error.code).toBe('final');
  });
});

describe('who may do what', () => {
  let id;
  let scorer;
  let player;
  let viewer;
  beforeAll(async () => {
    await newOwner();
    const who = await app.fan('Priya');
    id = await match({ visibility: 'private' }, 3, owner);
    [scorer, player, viewer] = [friend, who, await app.fan('Vik')];
    await join(scorer, (await link(id, 'scorer')).secret).expect(200);
    await join(player, (await link(id, 'player', 'b2')).secret).expect(200);
    await join(viewer, (await link(id, 'viewer')).secret).expect(200);
  });
  it('an outsider can’t find, read or change a private match anywhere', async () => {
    for (const who of [null, outsider, await app.admin()]) {
      const gone = await as(who, 'get', '/matches/nosuchmatch').expect(404);
      const r = await as(who, 'get', `/matches/${id}`).expect(404);
      expect(r.body).toEqual(gone.body);
      for (const path of ['/matches', '/matches?status=upcoming', '/matches?q=Sunday', '/matches?city=Pune']) expect((await as(who, 'get', path)).text).not.toContain(id);
      const c = live(id, who);
      expect(await c.closed).toBe(4404);
      if (!who) continue;
      for (const [method, path, data] of [['patch', '', { name: 'x' }], ['delete', '', undefined], ['post', '/publish', {}], ['post', '/scoring', {}], ['post', '/events', { base: 0, events: [{ id: randomUUID(), event: START }] }], ['get', '/invites', undefined], ['post', '/invites', { role: 'viewer' }], ['delete', '/invites/x', undefined], ['delete', '/members/x', undefined], ['post', '/ask', { question: 'score?' }], ['post', '/report', { reason: 'x' }]]) {
        expect((await as(who, method, `/matches/${id}${path}`, data)).status, `${method} ${path}`).toBe(404);
      }
    }
  });
  it('everyone else gets exactly what their part allows', async () => {
    const tries = [['patch', '', { city: 'Goa' }], ['delete', '/invites/x', undefined], ['get', '/invites', undefined], ['post', '/invites', { role: 'viewer' }], ['delete', '/members/x', undefined], ['delete', '', undefined]];
    for (const who of [scorer, player, viewer]) for (const [method, path, data] of tries) expect((await as(who, method, `/matches/${id}${path}`, data)).status, `${method} ${path}`).toBe(403);
    for (const who of [player, viewer]) {
      await send(who, id, 0, START).expect(403);
      await as(who, 'post', `/matches/${id}/scoring`, {}).expect(403);
    }
    for (const who of [scorer, player, viewer]) await read(id, who);
  });
  it('one person scores at a time, and a scorer can take over', async () => {
    expect((await send(scorer, id, 0, START).expect(409)).body.error.code).toBe('not_scoring');
    await as(scorer, 'post', `/matches/${id}/scoring`, {}).expect(200);
    await send(scorer, id, 0, START, ball({ off: 'bat', ran: 1 })).expect(200);
    expect((await send(owner, id, 2, ball()).expect(409)).body.error.code).toBe('not_scoring');
    expect((await as(owner, 'get', `/matches/${id}`)).body.match.scoringBy).toBe('Farhan');
    await send(scorer, id, 2, { type: 'finish', how: 'abandoned' }).expect(403);
  });
  it('removing people closes their live connection, and scoring returns to the admin', async () => {
    const c = live(id, scorer);
    await until(() => c.all.some((m) => m.type === 'event'));
    const { members } = (await as(owner, 'get', `/matches/${id}`)).body.match;
    await as(owner, 'delete', `/matches/${id}/members/${members.find((m) => m.name === 'Farhan').id}`).expect(200);
    expect(await c.closed).toBe(4403);
    await as(scorer, 'get', `/matches/${id}`).expect(404);
    await send(scorer, id, 2, ball()).expect(404);
    await send(owner, id, 2, ball({ striker: 'a2', other: 'a1' })).expect(200);
  });
  it('making a match private closes the door on strangers', async () => {
    const open = await match();
    const c = live(open, null);
    const mine = live(open, owner);
    await until(() => c.all.length && mine.all.length);
    await as(owner, 'patch', `/matches/${open}`, { visibility: 'private' }).expect(200);
    expect(await c.closed).toBe(4403);
    expect(mine.ws.readyState).toBe(1);
    mine.close();
    await as(null, 'get', `/matches/${open}`).expect(404);
  });
  it('links: once for a scorer or a player, until turned off for viewers', async () => {
    const scorerLink = await link(id, 'scorer');
    expect((await as(null, 'post', '/invites/open', { secret: scorerLink.secret }).expect(200)).body).toEqual({ role: 'scorer', match: { name: 'Sunday Cup', teams: ['Street Kings', 'Park XI'] }, player: null });
    const [x, y] = [await app.fan('X'), await app.fan('Y')];
    await join(x, scorerLink.secret).expect(200);
    await join(y, scorerLink.secret).expect(404);
    const view = await link(id, 'viewer');
    await join(y, view.secret).expect(200);
    await as(owner, 'delete', `/matches/${id}/invites/${view.id}`).expect(200);
    await join(await app.fan('Late'), view.secret).expect(404);
    expect((await join(y, (await link(id, 'player', 'b2')).secret).expect(409)).body.error.code).toBe('player_taken');
    const old = await link(id, 'scorer');
    await app.community.service.models.Invite.updateOne({ _id: old.id }, { $set: { expiresAt: new Date(1) } });
    await join(y, old.secret).expect(404);
    expect((await as(owner, 'get', `/matches/${id}/invites`)).text).not.toMatch(/hash|secret/);
  });
  it('never shows an email or an account id', async () => {
    const ids = [owner, player, viewer].flatMap((p) => [p.user.id, p.user.email]);
    for (const [who, path] of [[owner, `/matches/${id}`], [player, `/matches/${id}`], [owner, '/mine'], [null, '/matches']]) {
      const { text } = await as(who, 'get', path);
      for (const secret of ids) expect(text).not.toContain(secret);
    }
    expect((await as(player, 'get', `/matches/${id}`)).body.match.members).toBeUndefined();
  });
  it('the creator is in a team only if they said so', async () => {
    const watch = await read(await match());
    expect(JSON.stringify(watch.match.teams)).not.toContain('Olivia');
    const teams = body().teams;
    teams[1].players[0] = { id: 'b1', name: 'Olivia' };
    const playing = (await as(owner, 'get', `/matches/${await match({ teams, you: { plays: true, playerId: 'b1' } })}`)).body.match;
    expect(playing.you).toMatchObject({ owner: true, plays: true, playerId: 'b1' });
  });
});

describe('finding', () => {
  beforeAll(newOwner);
  it('searches, filters, orders and pages', async () => {
    const who = await app.fan('Lister');
    const ids = [];
    for (let i = 0; i < 4; i += 1) ids.push(await match({ name: `Monsoon Trophy ${i}`, city: i % 2 ? 'Kochi' : 'Delhi', ground: 'Maidan', startsAt: new Date(Date.now() + (i + 1) * 3_600_000).toISOString() }, 2, who));
    const get = async (q) => (await as(null, 'get', `/matches?status=upcoming&${q}`).expect(200)).body;
    expect((await get('q=monsoon tro')).matches.map((m) => m.id)).toEqual(ids);
    expect((await get('q=MONSOON&city=koc')).matches.map((m) => m.id)).toEqual([ids[1], ids[3]]);
    expect((await get('q=monsoon&ground=maidan&city=delhi')).matches).toHaveLength(2);
    const one = await get('q=monsoon&limit=3');
    expect(one.matches).toHaveLength(3);
    expect((await get(`q=monsoon&limit=3&after=${one.next}`)).matches.map((m) => m.id)).toEqual([ids[3]]);
    expect((await get('q=.*')).matches.length).toBe((await get('')).matches.length); // plain text, not a pattern
    expect((await get('q=street kings')).matches.length).toBeGreaterThan(0);
    await as(who, 'post', '/matches', body()).expect(201);
  });
  it('a report reaches the site’s admin, who can hide and restore the match', async () => {
    const id = await match({ name: 'Reported Match' });
    await as(null, 'post', `/matches/${id}/report`, { reason: 'x' }).expect(401);
    await as(outsider, 'post', `/matches/${id}/report`, { reason: 'Real child’s full name' }).expect(201);
    await as(outsider, 'get', '/reports').expect(403);
    const admin = await app.admin();
    expect((await as(admin, 'get', '/reports').expect(200)).body.reports.find((r) => r.id === id).reasons[0].text).toMatch(/child/);
    await as(owner, 'post', `/reports/${id}/hide`, {}).expect(403);
    await as(admin, 'post', `/reports/${id}/hide`, {}).expect(200);
    await as(null, 'get', `/matches/${id}`).expect(404);
    expect((await as(null, 'get', '/matches?q=reported')).text).not.toContain(id);
    await as(admin, 'post', `/reports/${id}/keep`, {}).expect(200);
    await as(null, 'get', `/matches/${id}`).expect(200);
    await send(admin, id, 0, START).expect(403); // the site's admin role gives nothing inside a match
  });
});

describe('live', () => {
  beforeAll(newOwner);
  it('sends every event once, in order, to those who join early, late and again', async () => {
    const id = await match({ overs: 5 });
    await send(owner, id, 0, START, ball()).expect(200);
    const early = live(id, null);
    await until(() => early.all.length === 3);
    for (let i = 2; i < 8; i += 1) await send(owner, id, i, ball(i === 7 ? { striker: 'a2', other: 'a1', bowler: 'b2' } : {})).expect(200);
    const again = live(id, null, 5);
    const seqs = (c) => c.all.filter((m) => m.type === 'event').map((m) => m.event.seq);
    await until(() => seqs(early).length === 8 && seqs(again).length === 3);
    expect(seqs(early)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(seqs(again)).toEqual([6, 7, 8]);
    expect(JSON.stringify(early.all)).not.toContain(owner.user.id);
    const demo = app.ws('matchId=demo');
    await until(() => demo.all.length);
    await send(owner, id, 8, ball({ striker: 'a2', other: 'a1', bowler: 'b2' })).expect(200);
    await until(() => seqs(early).length === 9);
    expect(demo.all.every((m) => m.matchId === 'demo')).toBe(true); // nothing leaks into the main hub
    [early, again, demo].forEach((c) => c.close());
  });
  it('a crowd costs one read of the database for each ball, not one for each viewer', async () => {
    const id = await match();
    await send(owner, id, 0, START).expect(200);
    const crowd = Array.from({ length: 40 }, () => live(id));
    await until(() => crowd.every((c) => c.all.some((m) => m.type === 'event')));
    const { Event } = app.community.service.models;
    const find = vi.spyOn(Event, 'find');
    for (let base = 1; base <= 5; base += 1) await send(owner, id, base, ball({ kind: 'wide' })).expect(200);
    await until(() => crowd.every((c) => c.all.filter((m) => m.type === 'event').length === 6));
    const reads = find.mock.calls.length;
    find.mockRestore();
    crowd.forEach((c) => { expect(c.all.filter((m) => m.type === 'event').map((m) => m.event.seq)).toEqual([1, 2, 3, 4, 5, 6]); c.close(); });
    expect(reads).toBeLessThanOrEqual(5 * 4); // the scorer's own reads, the viewers' one, and a little room
  });
});

describe('Ask', () => {
  beforeAll(newOwner);
  it('answers from the score and refuses the rest', async () => {
    const id = await match();
    const ask = async (question) => (await as(friend, 'post', `/matches/${id}/ask`, { question }).expect(200)).body;
    expect((await ask('what is the score?')).answer).toMatch(/hasn’t started/);
    await send(owner, id, 0, START, ball({ off: 'bat', boundary: 4 }), ball({ kind: 'wide' })).expect(200);
    expect((await ask('what is the score?')).answer).toBe('Street Kings 5/0 (0.1 overs).');
    expect((await ask('Who is the top scorer')).answer).toBe('Asha 1 of Street Kings has the most runs: 4 from 1 ball.');
    expect((await ask('how many wides')).answer).toMatch(/1 wide,/);
    expect(await ask('who will win the world cup')).toMatchObject({ answered: false });
  });
});

describe('without its database', () => {
  it('is off in production, and the main matches are untouched', async () => {
    const other = await boot({ env: { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), PORT: '0' } });
    expect((await other.api.get(`${C}/matches`).expect(200)).body.enabled).toBe(false);
    await other.api.post(`${C}/matches`).send({}).expect(503);
    expect((await other.api.get('/api/matches').expect(200)).body.matches).toHaveLength(2);
    await other.close();
  });
});
