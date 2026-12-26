import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { build } from '../../../shared/community/engine.js';
import { CommunityService } from '../../src/community/service.js';
import { boot, connect, until } from '../helpers.js';

let app;
let owner;
let service;
const as = (who, method, path, body) => { const r = app.api[method](`/api/community${path}`); if (who) r.set(who.auth); return body === undefined ? r : r.send(body); };
const squad = (id) => [1, 2, 3].map((i) => ({ id: `${id}${i}`, name: `${id === 'a' ? 'Asha' : 'Bilal'} ${i}` }));
async function match({ publish = true, ...extra } = {}) {
  const { id } = (await as(owner, 'post', '/matches', { name: 'Sunday Cup', visibility: 'public', overs: 2, you: { plays: false }, teams: [{ name: 'Kings', players: squad('a') }, { name: 'Park', players: squad('b') }], ...extra }).expect(201)).body.match;
  if (publish) await as(owner, 'post', `/matches/${id}/publish`, {}).expect(200);
  return id;
}
const toss = (id, who = owner) => as(who, 'post', `/matches/${id}/toss`, {});
const skip = (id, who = owner) => as(who, 'post', `/matches/${id}/toss/skip`, {});
const decide = (id, decision, who = owner) => as(who, 'patch', `/matches/${id}`, { toss: decision });
const read = async (id, who = owner) => (await as(who, 'get', `/matches/${id}`).expect(200)).body;
const stored = async (id) => (await service.models.Match.findById(id).lean()).toss;
const send = (id, event, base = 0, who = owner) => as(who, 'post', `/matches/${id}/events`, { base, events: [{ id: randomUUID(), event }] });

beforeAll(async () => {
  app = await boot();
  expect(await app.community.ready).toBe(true);
  service = app.community.service;
});
afterAll(() => app.close());
beforeEach(async () => { owner = await app.fan('Olivia'); });

describe('tossing the coin', () => {
  it('shows heads or tails, about as often', () => {
    const { coin } = new CommunityService({});
    const heads = Array.from({ length: 4000 }, coin).filter((side) => side === 'heads').length;
    expect(heads).toBeGreaterThan(1800);
    expect(heads).toBeLessThan(2200);
    expect(new Set(Array.from({ length: 200 }, coin))).toEqual(new Set(['heads', 'tails']));
  });

  it('is kept, and asking again gets the same side', async () => {
    const id = await match({ publish: false });
    expect((await read(id)).match.toss).toBe(null);
    const { side, at } = (await toss(id).expect(200)).body.match.toss;
    expect(['heads', 'tails']).toContain(side);
    for (let i = 0; i < 12; i += 1) expect((await toss(id).expect(200)).body.match.toss).toEqual({ status: 'tossed', side, at });
    expect((await read(id)).match.toss).toEqual({ status: 'tossed', side, at });
    expect(await stored(id)).toEqual({ status: 'tossed', side, at });
  });

  it('many requests at once, to two servers, toss it once', async () => {
    const id = await match();
    const twin = new CommunityService({ models: service.models, bus: { publish() {} }, log: service.log });
    const user = { _id: owner.user.id };
    const all = await Promise.all(Array.from({ length: 24 }, (_, i) => (i % 2 ? service : twin).flip(id, user)));
    expect(new Set(all.map((m) => `${m.toss.side} ${m.toss.at}`)).size).toBe(1);
    expect((await stored(id)).side).toBe(all[0].toss.side);
  });

  it('a toss and a skip at the same moment leave one clear answer', async () => {
    for (let i = 0; i < 6; i += 1) {
      const id = await match({ publish: false });
      const twin = new CommunityService({ models: service.models, bus: { publish() {} }, log: service.log });
      const user = { _id: owner.user.id };
      const [flipped] = await Promise.allSettled([service.flip(id, user), twin.skipToss(id, user)]);
      expect(await stored(id)).toMatchObject({ status: 'tossed', side: flipped.value.toss.side });
    }
  });

  it('nobody else can toss, skip or decide', async () => {
    const [scorer, outsider] = [await app.fan('Farhan'), await app.fan('Zed')];
    const id = await match();
    const { secret } = (await as(owner, 'post', `/matches/${id}/invites`, { role: 'scorer' }).expect(201)).body.invite;
    await as(scorer, 'post', '/invites/accept', { secret }).expect(200);
    for (const go of [toss, skip, (x, who) => decide(x, { winner: 'a', chose: 'bat' }, who)]) {
      await go(id, null).expect(401);
      for (const who of [scorer, outsider, await app.admin()]) await go(id, who).expect(403);
    }
    expect(await stored(id)).toBe(null);
    const hidden = await match({ visibility: 'private' });
    await toss(hidden, outsider).expect(404);
    await skip(hidden, outsider).expect(404);
  });

  it('the page can’t name the side', async () => {
    const id = await match();
    expect((await decide(id, { winner: 'a', chose: 'bat', side: 'heads' }).expect(400)).body.error.code).toBe('invalid_input');
    await as(owner, 'post', '/matches', { name: 'x', toss: { status: 'tossed', side: 'heads' } }).expect(400);
    await toss(id).send({ side: 'edge' }).expect(200);
    expect(['heads', 'tails']).toContain((await stored(id)).side);
  });

  it('the winner and their choice are saved beside it, and can be put right before the start', async () => {
    const id = await match();
    const coin = (({ side, at }) => ({ side, at }))((await toss(id).expect(200)).body.match.toss);
    await decide(id, { winner: 'b', chose: 'bat' }).expect(200);
    expect((await decide(id, { winner: 'b', chose: 'bowl' }).expect(200)).body.match.toss).toEqual({ status: 'done', ...coin, winner: 'b', chose: 'bowl' });
    expect((await toss(id).expect(200)).body.match.toss).toEqual({ status: 'done', ...coin, winner: 'b', chose: 'bowl' });
    expect((await decide(id, null).expect(200)).body.match.toss).toEqual({ status: 'tossed', ...coin });
    expect((await send(id, { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' }).expect(422)).body.error.code).toBe('no_toss');
    await decide(id, { winner: 'b', chose: 'bowl' }).expect(200);
    await send(id, { type: 'start', openers: ['a1', 'a2'], bowler: 'b1' }).expect(200);
    expect((await decide(id, { winner: 'a', chose: 'bat' }).expect(409)).body.error.code).toBe('match_started');
    await decide(id, { winner: 'b', chose: 'bowl' }).expect(200); // nothing changes
    expect((await toss(id).expect(200)).body.match.toss).toMatchObject(coin);
  });

  it('skipping can’t be used to get another try', async () => {
    const id = await match();
    const { toss: before } = (await toss(id).expect(200)).body.match;
    expect((await skip(id).expect(409)).body.error.code).toBe('toss_done');
    await decide(id, null).expect(200);
    expect((await toss(id).expect(200)).body.match.toss).toEqual(before);
  });

  it('people watching hear about it', async () => {
    const id = await match();
    const c = connect(`ws://127.0.0.1:${app.port}/ws/community`);
    await c.opened;
    c.ws.send(JSON.stringify({ type: 'watch', matchId: id, since: 0 }));
    await until(() => c.all.some((m) => m.type === 'hello'));
    const { side } = (await toss(id).expect(200)).body.match.toss;
    await until(() => c.all.some((m) => m.type === 'match' && m.match.toss?.side === side));
    c.ws.close();
  });
});

describe('skipping the toss', () => {
  it('says so, and names no winner, side or decision', async () => {
    const id = await match({ publish: false });
    const { toss: t } = (await skip(id).expect(200)).body.match;
    expect(t).toEqual({ status: 'skipped', at: expect.any(Number) });
    expect((await skip(id).expect(200)).body.match.toss).toEqual(t);
    expect(await stored(id)).toEqual(t);
    await as(owner, 'post', `/matches/${id}/publish`, {}).expect(200);
    const { answer } = (await as(owner, 'post', `/matches/${id}/ask`, { question: 'Who won the toss?' }).expect(200)).body;
    expect(answer).toBe('There was no toss for this match.');
  });

  it('the scorer says who bats, and the match goes on as usual', async () => {
    const id = await match();
    await skip(id).expect(200);
    expect((await send(id, { type: 'start', openers: ['b1', 'b2'], bowler: 'a1' }).expect(422)).body.error.code).toBe('need_side');
    await send(id, { type: 'start', bats: 'b', openers: ['b1', 'b2'], bowler: 'a1' }).expect(200);
    await send(id, { type: 'ball', kind: 'valid', striker: 'b1', other: 'b2', bowler: 'a1', off: 'bat', boundary: 4 }, 1).expect(200);
    const { match: m, events } = await read(id);
    expect(build(m, events).innings[0]).toMatchObject({ batting: 'b', runs: 4 });
    expect(m.toss.winner).toBeUndefined();
    expect((await toss(id).expect(409)).body.error.code).toBe('match_started');
  });

  it('saving the step without a decision doesn’t undo it', async () => {
    const id = await match({ publish: false });
    const { toss: t } = (await skip(id).expect(200)).body.match;
    expect((await decide(id, null).expect(200)).body.match.toss).toEqual(t);
  });

  it('can still be tossed before the start', async () => {
    const id = await match();
    await skip(id).expect(200);
    expect((await toss(id).expect(200)).body.match.toss.status).toBe('tossed');
  });
});

it('a match whose toss was written down before there was a coin still works', async () => {
  const id = await match();
  await service.models.Match.updateOne({ _id: id }, { $set: { toss: { winner: 'a', chose: 'bowl' } } });
  expect((await read(id)).match.toss).toEqual({ status: 'done', winner: 'a', chose: 'bowl' });
  expect((await toss(id).expect(409)).body.error.code).toBe('toss_done');
  await send(id, { type: 'start', openers: ['b1', 'b2'], bowler: 'a1' }).expect(200);
});
