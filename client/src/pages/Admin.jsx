import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ConfirmDialog, Field } from '../components/Dialogs.jsx';
import { Crest } from '../components/icons.jsx';
import { toast } from '../components/Toasts.jsx';
import { Button, Notice, Page, PageHead, Problem, Skeleton, Tag } from '../components/ui.jsx';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { plural } from '../utils/match.js';

const OUTCOMES = [
  ['Runs', [['dot', 'Dot ball'], ['one', 'Single'], ['two', 'Two'], ['three', 'Three'], ['four', 'Four'], ['six', 'Six']]],
  ['Wickets', [['wicket', 'Any wicket'], ['bowled', 'Bowled'], ['caught', 'Caught'], ['lbw', 'LBW'], ['run out', 'Run out'], ['stumped', 'Stumped'], ['hit wicket', 'Hit wicket']]],
  ['Extras', [['wide', 'Wide'], ['noball', 'No-ball'], ['bye', 'Byes'], ['legbye', 'Leg byes']]],
];
const MATCHES = [['demo', 'Quick match'], ['feature', 'Featured match']];
const MOST = 30;

function uptime(seconds) {
  const [d, h, min] = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60];
  return d ? `${plural(d, 'day')} ${h} h` : h ? `${h} h ${min} min` : min ? `${min} min` : 'Under a minute';
}

function Matches({ matches }) {
  return (
    <section aria-labelledby="matches-title">
      <h2 id="matches-title">Matches</h2>
      <ul className="control-matches">
        {matches.map((m) => (
          <li key={m.id}>
            <div><Link to={`/match/${m.id}`}><b>{m.title}</b></Link><p className="muted small">{MATCHES.find(([k]) => k === m.id)?.[1] ?? m.id}, {m.innings === 1 ? 'first innings' : 'the chase'}, ball {m.seq.toLocaleString()} stored</p></div>
            <p className="num"><Crest team={m.teams.find((t) => t.id === m.score.teamId)} /><b>{m.score.runs}/{m.score.wickets}</b><span className="muted small">{m.score.overs} overs</span></p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function System({ s }) {
  const sim = s.simulator;
  const rows = [
    ['Simulator', sim ? <Tag tone="good">{sim.leader ? 'Bowling' : 'Standing by'}</Tag> : <Tag>In another process</Tag>, sim && (sim.leader ? `This instance bowls the quick match, a ball every ${sim.intervalMs / 1000} seconds.` : 'Another instance is bowling. This one takes over if it stops.')],
    ['AI', s.ai.provider === 'none' ? <Tag>Not set up</Tag> : s.ai.available ? <Tag tone="good">Working</Tag> : <Tag tone="near">Paused</Tag>, s.ai.provider === 'none' ? 'Automatic lines are used instead.' : s.ai.available ? `Provider: ${s.ai.provider}.` : `${s.ai.provider} had errors. Automatic lines fill in until it recovers.`],
    ['Redis', s.redis ? <Tag tone="good">Connected</Tag> : <Tag>Not used</Tag>, s.redis ? 'Several instances share one match.' : 'Fine for a single instance.'],
  ];
  const facts = [
    ['Watching the quick match', s.viewers.toLocaleString()],
    ['Running for', uptime(s.uptimeSeconds)],
    ['Memory', `${s.memoryMb} MB`],
    ['Commentary since start', sim ? `${sim.commentary.ai.toLocaleString()} by AI, ${sim.commentary.auto.toLocaleString()} automatic` : 'Not known here'],
  ];
  return (
    <section aria-labelledby="system-title">
      <h2 id="system-title">System</h2>
      <dl className="services">{rows.map(([name, tag, note]) => <div key={name}><dt>{name}</dt><dd>{tag}{note && <span className="muted small">{note}</span>}</dd></div>)}</dl>
      <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd className="num">{value}</dd></div>)}</dl>
    </section>
  );
}

function BowlForm({ onDone }) {
  const [form, setForm] = useState({ match: 'demo', balls: '1', outcome: '' });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (e) => { setForm({ ...form, [e.target.name]: e.target.value }); setError(''); };
  const count = Number(form.balls);
  const wrong = Number.isInteger(count) && count >= 1 && count <= MOST ? '' : `Enter a whole number from 1 to ${MOST}.`;
  const where = MATCHES.find(([k]) => k === form.match)[1].toLowerCase();

  async function bowl() {
    setBusy(true);
    setError('');
    try {
      const r = await api(`/matches/${form.match}/simulate`, { method: 'POST', body: { balls: count, ...(form.outcome ? { outcome: form.outcome } : {}) } });
      toast(`Bowled ${plural(r.balls.length, 'ball')} in the ${where}, up to ball ${r.balls.at(-1).seq.toLocaleString()}.`, { tone: 'good' });
      onDone();
    } catch (e) { setError(e.message); } finally { setBusy(false); setAsking(false); }
  }
  function submit(e) {
    e.preventDefault();
    if (wrong) { setError(wrong); e.currentTarget.elements.balls.focus(); } else if (count > 1) setAsking(true); else bowl();
  }
  return (
    <section className="control" aria-labelledby="bowl-title">
      <h2 id="bowl-title">Bowl extra balls</h2>
      <p className="muted small">They go to everyone watching, count in the score, and stay in the match for good.</p>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Match" as="select" name="match" value={form.match} onChange={set}>{MATCHES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Field>
        <Field label="How many" name="balls" type="number" inputMode="numeric" min="1" max={MOST} value={form.balls} onChange={set} hint={`1 to ${MOST}`} error={error === wrong && error} />
        <Field label="Outcome" as="select" name="outcome" value={form.outcome} onChange={set}>
          <option value="">Let the simulator decide</option>
          {OUTCOMES.map(([group, list]) => <optgroup key={group} label={group}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup>)}
        </Field>
        {error && error !== wrong && <Problem>{error}</Problem>}
        <Button type="submit" variant="primary" busy={busy && !asking} disabled={busy}>{wrong || count === 1 ? 'Bowl' : `Bowl ${count} balls`}</Button>
      </form>
      <ConfirmDialog open={asking} title={`Bowl ${plural(count, 'ball')}?`} action={`Bowl ${plural(count, 'ball')}`} busy={busy} onConfirm={bowl} onCancel={() => setAsking(false)}>
        <p>Everyone watching the {where} sees them at once. They can&rsquo;t be taken back.</p>
      </ConfirmDialog>
    </section>
  );
}

export function AdminPage() {
  const { user, askToLogin } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const admin = user?.role === 'admin';
  const load = useCallback(() => Promise.all([api('/admin/status'), api('/matches')])
    .then(([status, { matches }]) => { setData({ status, matches }); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => {
    if (!admin) return undefined;
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [admin, load]);
  if (!admin) {
    return (
      <Page className="admin" title="Match control | Krikbuzz Live">
        <Notice level="h1" title="This page is for match admins" action={user ? <Button to="/">Go to the live matches</Button> : <Button variant="primary" onClick={() => askToLogin('Use an admin account.', 'login')}>Log in</Button>}>
          {user ? 'Your account can watch, predict and chat, but not run the matches.' : 'Log in with an admin account to run the matches.'}
        </Notice>
      </Page>
    );
  }
  return (
    <Page className="admin" title="Match control | Krikbuzz Live">
      <PageHead title="Match control" note="Watch over the main matches, and bowl a ball when you need one."><Button icon="flag" to="/community/reports">Reported matches</Button></PageHead>
      {error && <Problem>{data ? `${error} These figures may be out of date.` : error}</Problem>}
      <div className="admin-grid">
        <div className="admin-main">{data ? <><Matches matches={data.matches} /><System s={data.status} /></> : !error && <Skeleton lines={7} label="Loading status" />}</div>
        <BowlForm onDone={load} />
      </div>
    </Page>
  );
}
