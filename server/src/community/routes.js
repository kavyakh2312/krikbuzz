import { Router } from 'express';
import { HttpError, parse } from '../common/errors.js';
import { enforceLimit } from '../common/rateLimit.js';
import { askBody, eventsBody, inviteBody, listQuery, matchBody, newMatch, reportBody, secretBody } from './schema.js';

/** Everything under /api/community. The service checks who may do what; nothing here trusts the page. */
export function communityRouter({ service, auth, limiter, ask }) {
  const r = Router();
  const limit = (name, n, ms, message) => async (req, _res, next) => {
    await enforceLimit(limiter, `community:${name}:${req.user?._id ?? req.ip}`, n, ms, message);
    next();
  };
  const write = [auth.required, limit('write', 240, 60_000, 'Too many changes at once. Wait a moment.')];

  r.get('/matches', auth.optional, limit('list', 120, 60_000, 'Too many searches at once. Wait a moment.'), async (req, res) => {
    res.json({ enabled: true, ...(await service.list(parse(listQuery, req.query))) });
  });
  r.get('/mine', auth.required, async (req, res) => res.json({ matches: await service.mine(req.user) }));
  r.post('/matches', ...write, async (req, res) => res.status(201).json({ match: await service.create(req.user, parse(newMatch, req.body)) }));
  r.get('/matches/:id', auth.optional, async (req, res) => res.json(await service.full(req.params.id, req.user)));
  r.patch('/matches/:id', ...write, async (req, res) => res.json({ match: await service.change(req.params.id, req.user, parse(matchBody, req.body)) }));
  r.delete('/matches/:id', ...write, async (req, res) => { await service.remove(req.params.id, req.user); res.json({ ok: true }); });
  r.post('/matches/:id/publish', ...write, async (req, res) => res.json({ match: await service.publish(req.params.id, req.user) }));
  r.post('/matches/:id/toss', ...write, async (req, res) => res.json({ match: await service.flip(req.params.id, req.user) }));
  r.post('/matches/:id/toss/skip', ...write, async (req, res) => res.json({ match: await service.skipToss(req.params.id, req.user) }));
  r.post('/matches/:id/scoring', ...write, async (req, res) => res.json({ match: await service.takeOver(req.params.id, req.user) }));
  r.post('/matches/:id/events', ...write, async (req, res) => {
    const out = await service.score(req.params.id, req.user, parse(eventsBody, req.body));
    res.status(out.refused && !out.accepted.length ? 422 : 200).json(out.refused ? { ...out, error: { code: out.refused.code, message: out.refused.message } } : out);
  });

  r.get('/matches/:id/invites', auth.required, async (req, res) => res.json({ invites: await service.invites(req.params.id, req.user) }));
  r.post('/matches/:id/invites', ...write, async (req, res) => res.status(201).json({ invite: await service.invite(req.params.id, req.user, parse(inviteBody, req.body)) }));
  r.delete('/matches/:id/invites/:invite', ...write, async (req, res) => { await service.turnOff(req.params.id, req.user, req.params.invite); res.json({ ok: true }); });
  r.delete('/matches/:id/members/:member', ...write, async (req, res) => res.json({ match: await service.removeMember(req.params.id, req.user, req.params.member) }));
  // The link's secret travels in the body, never in an address that a log would keep.
  r.post('/invites/open', limit('open', 60, 60_000, 'Too many tries. Wait a moment.'), async (req, res) => res.json(await service.openLink(parse(secretBody, req.body).secret)));
  r.post('/invites/accept', ...write, async (req, res) => res.json(await service.accept(req.user, parse(secretBody, req.body).secret)));

  r.post('/matches/:id/ask', auth.required, limit('ask', 20, 60_000, 'You can ask 20 questions a minute.'), async (req, res) => {
    const { question } = parse(askBody, req.body);
    res.json(await ask.answer(await service.see(req.params.id, req.user), question));
  });
  r.post('/matches/:id/report', auth.required, limit('report', 10, 86_400_000, 'You have reported a lot today. Try again tomorrow.'), async (req, res) => {
    await service.report(req.params.id, req.user, parse(reportBody, req.body));
    res.status(201).json({ ok: true });
  });
  r.get('/reports', auth.admin, async (_req, res) => res.json({ reports: await service.reports() }));
  r.post('/reports/:id/hide', auth.admin, async (req, res) => { await service.settle(req.params.id, true); res.json({ ok: true }); });
  r.post('/reports/:id/keep', auth.admin, async (req, res) => { await service.settle(req.params.id, false); res.json({ ok: true }); });
  r.use(() => { throw new HttpError(404, 'not_found', 'There is nothing at this address.'); });
  return r;
}
