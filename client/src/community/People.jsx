import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/Dialogs.jsx';
import { Button, Problem, Tag } from '../components/ui.jsx';
import { api } from '../services/api.js';
import { day } from './model.js';
import { share } from './parts.jsx';

const ROLE = { scorer: 'Scorer', player: 'Player', viewer: 'Viewer' };

/** Who is in the match, and the links that let others in. Only the match admin sees this. */
export function People({ match, onMatch }) {
  const [links, setLinks] = useState([]);
  const [made, setMade] = useState(null); // shown once: the server keeps no copy of the secret
  const [player, setPlayer] = useState('');
  const [error, setError] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const base = `/community/matches/${match.id}`;
  const players = match.teams.flatMap((t) => t.players);
  const name = (id) => players.find((p) => p.id === id)?.name;
  const run = async (work) => { setError(null); try { await work(); } catch (e) { setError(e.message); } };
  const load = () => run(async () => setLinks((await api(`${base}/invites`)).invites));
  useEffect(() => { load(); }, [match.id]);
  const invite = (role, playerId) => run(async () => {
    const { invite: i } = await api(`${base}/invites`, { method: 'POST', body: { role, ...(playerId && { playerId }) } });
    setMade({ ...i, url: `${location.origin}/community/join#${i.secret}` });
    setPlayer('');
    load();
  });
  const taken = [match.you.playerId, ...match.members.map((m) => m.playerId)];
  const open = links.filter((l) => !l.used && !(l.expiresAt && new Date(l.expiresAt) < new Date()));
  return (
    <section className="people" aria-label="People">
      <h2>People and links</h2>
      <p className="muted">Send a link to let someone in. They need an account, and nobody sees anyone’s email.</p>
      <div className="people-make">
        <Button onClick={() => invite('scorer')}>Scorer link</Button>
        {match.visibility === 'private' && <Button onClick={() => invite('viewer')}>Viewing link</Button>}
        <select aria-label="A link for a player" value={player} onChange={(e) => { if (e.target.value) invite('player', e.target.value); }}>
          <option value="">Player link for…</option>
          {match.teams.map((t) => <optgroup key={t.id} label={t.name}>{t.players.filter((p) => !taken.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>)}
        </select>
      </div>
      {error && <Problem>{error}</Problem>}
      {made && (
        <div className="made" role="status">
          <p><b>{ROLE[made.role]} link{made.playerId ? ` for ${name(made.playerId)}` : ''} is ready.</b> {made.role === 'scorer' ? 'It works once, for the next 24 hours.' : made.role === 'player' ? 'It works once.' : 'It works until you turn it off.'} Copy it now: it isn’t shown again.</p>
          <Button variant="primary" icon="share" onClick={() => share({ title: match.name, text: `Join ${match.name} as a ${made.role}`, url: made.url })}>Send or copy the link</Button>
        </div>
      )}
      <ul className="people-list">
        {match.members.map((m) => (
          <li key={m.id}><span><b>{m.name}</b> <span className="muted">{m.playerId && `plays as ${name(m.playerId)}`}</span></span><span className="tags">{m.roles.map((r) => <Tag key={r}>{ROLE[r]}</Tag>)}</span><Button size="sm" variant="quiet" onClick={() => setLeaving(m)}>Remove</Button></li>
        ))}
        {open.map((l) => (
          <li key={l.id}><span>{ROLE[l.role]} link{l.playerId ? ` for ${name(l.playerId)}` : ''} <span className="muted">made {day(l.createdAt)}, {l.role === 'viewer' ? 'on' : 'not used yet'}</span></span><Button size="sm" variant="quiet" onClick={() => run(async () => { await api(`${base}/invites/${l.id}`, { method: 'DELETE' }); if (made?.id === l.id) setMade(null); load(); })}>Turn off</Button></li>
        ))}
      </ul>
      <ConfirmDialog open={Boolean(leaving)} title={`Remove ${leaving?.name}?`} action="Remove" onCancel={() => setLeaving(null)}
        onConfirm={() => { const m = leaving; setLeaving(null); run(async () => onMatch((await api(`${base}/members/${m.id}`, { method: 'DELETE' })).match)); }}>
        <p>They lose what they could do in this match{match.visibility === 'private' ? ', and can’t watch it any more' : ''}. Balls they scored stay.</p>
      </ConfirmDialog>
    </section>
  );
}
