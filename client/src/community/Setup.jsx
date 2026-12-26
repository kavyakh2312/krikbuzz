import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { localRules, RULES, SETTINGS } from '../../../shared/community/settings.js';
import { tossText } from '../../../shared/community/words.js';
import { ConfirmDialog, Field } from '../components/Dialogs.jsx';
import { Icon } from '../components/icons.jsx';
import { Button, IconButton, Notice, Page, PageHead, Problem, Skeleton } from '../components/ui.jsx';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { day, plural } from './model.js';
import { Pick, Stepper, Switch } from './parts.jsx';
import { TossStep } from './Toss.jsx';

const STEPS = [['match', 'Match'], ['teams', 'Teams'], ['rules', 'Rules'], ['part', 'Your part'], ['toss', 'Toss'], ['review', 'Review']];
const { text: LONG, players: SIZE, overs: OVERS } = SETTINGS;
const playerId = () => `p${Math.random().toString(36).slice(2, 10)}`;
const local = (at) => { if (!at) return ''; const d = new Date(at); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

const BLANK = { name: '', description: '', city: '', ground: '', startsAt: '', visibility: null, teams: [{ name: '', players: [] }, { name: '', players: [] }], overs: '', rules: RULES, wheel: true, toss: {}, you: { plays: null, playerId: null } };
const fromMatch = (m) => ({
  name: m.name, description: m.description, city: m.city, ground: m.ground, startsAt: local(m.startsAt), visibility: m.visibility,
  teams: m.teams.map((t, i) => ({ name: t.name === `Team ${'AB'[i]}` && !t.players.length ? '' : t.name, players: t.players })),
  overs: m.overs ?? '', rules: { ...RULES, ...m.rules }, wheel: m.wheel, toss: m.toss?.winner ? { winner: m.toss.winner, chose: m.toss.chose } : {}, you: { plays: m.you.plays, playerId: m.you.playerId },
});

function LogInFirst() {
  const { askToLogin } = useAuth();
  return <Page title="Create a match | Krikbuzz Live"><Notice level="h1" title="Log in to set up a match" action={<Button variant="primary" onClick={() => askToLogin('Create an account to set up a match and score it.')}>Create an account or log in</Button>}>Your account keeps the match, and lets you hand over the scoring.</Notice></Page>;
}

export function NewPage() {
  const { user } = useAuth();
  if (!user) return <LogInFirst />;
  return <Wizard form={BLANK} />;
}

export function SetupPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [m, setM] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { if (user) api(`/community/matches/${id}`).then((r) => setM({ ...r.match, started: r.events.length > 0 })).catch(setError); }, [id, user?.id]);
  if (!user) return <LogInFirst />;
  if (error) return <Page title="Set up a match | Krikbuzz Live"><Notice level="h1" title={error.status === 404 ? 'There is no match here' : 'The match didn’t load'} action={<Button variant="primary" to="/community/mine">Your matches</Button>}>{error.status === 404 ? 'The address may be wrong, or it is a private match.' : error.message}</Notice></Page>;
  if (!m) return <Page title="Set up a match | Krikbuzz Live"><Skeleton lines={6} /></Page>;
  if (!m.you.owner) return <Page title="Set up a match | Krikbuzz Live"><Notice level="h1" title="Only the match admin can change this match" action={<Button variant="primary" to={`/community/${id}`}>See the match</Button>} /></Page>;
  return <Wizard key={id} form={fromMatch(m)} match={m} />;
}

/** The part of the match each step fills in, as the server wants it. */
function bodyOf(step, f) {
  const trimmed = (t, i) => ({ name: t.name.trim() || `Team ${'AB'[i]}`, players: t.players.map(({ id, name, hand, keeper }) => ({ id, name, hand: hand ?? 'right', keeper: Boolean(keeper) })) });
  switch (step) {
    case 'match': return { name: f.name, description: f.description, city: f.city, ground: f.ground, startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : null, ...(f.visibility && { visibility: f.visibility }), teams: f.teams.map(trimmed) };
    case 'teams': return { teams: f.teams.map(trimmed) };
    case 'rules': return { overs: f.overs, rules: f.rules, wheel: f.wheel };
    case 'part': return { you: f.you };
    case 'toss': return f.toss.winner && f.toss.chose ? { toss: f.toss } : null; // a coin or a skip is already saved
    default: return null;
  }
}

/** What is still missing in a step, in words, or null. */
function missing(step, f, m) {
  if (step === 'match') {
    if (!f.name.trim()) return 'Give the match a name.';
    if (!f.teams.every((t) => t.name.trim())) return 'Name both teams.';
    if (!f.visibility) return 'Choose who can watch.';
  }
  if (step === 'teams') return sizes(f).problem;
  if (step === 'rules' && !(Number.isInteger(f.overs) && f.overs >= OVERS.min && f.overs <= OVERS.max)) return `Enter the overs as a whole number, from ${OVERS.min} to ${OVERS.max}.`;
  if (step === 'rules' && f.rules.wickets && f.teams[0].players.length && f.rules.wickets > f.teams[0].players.length) return 'The wicket limit is higher than the number of players.';
  if (step === 'part') {
    if (f.you.plays === null) return 'Choose how you will take part.';
    if (f.you.plays && !f.teams.some((t) => t.players.some((p) => p.id === f.you.playerId))) return 'Choose which player you are.';
  }
  // Once the coin has landed, somebody won it. Before that, the toss can wait.
  if (step === 'toss' && m?.toss?.side && !(f.toss.winner && f.toss.chose)) return f.toss.winner ? 'Choose whether they bat or bowl first.' : 'Choose who won the toss.';
  return null;
}

function sizes(f) {
  const [a, b] = f.teams;
  const [x, y] = [a.players.length, b.players.length];
  if (x !== y) {
    const [short, n] = x < y ? [a, y - x] : [b, x - y];
    return { problem: `${short.name || 'One team'} is ${plural(n, 'player')} short. Both teams need the same number.` };
  }
  if (x < SIZE.min) return { problem: `Each team needs ${SIZE.min} players or more.` };
  return { problem: null, note: `${x} a side${x > 11 ? '. Only eleven may field at a time.' : ''}` };
}

function Wizard({ form, match }) {
  const [f, setF] = useState(form);
  const [m, setM] = useState(match);
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const go = useNavigate();
  const started = Boolean(m?.started);
  const steps = started ? STEPS.filter(([k]) => ['match', 'teams'].includes(k)) : STEPS;
  const asked = params.get('step');
  const step = m && steps.some(([k]) => k === asked) ? asked : 'match';
  const at = steps.findIndex(([k]) => k === step);
  const change = (patch) => { setF((was) => ({ ...was, ...patch })); setError(null); };
  const line = useRef(null);
  useEffect(() => { const now = line.current.querySelector('[aria-current]'); line.current.scrollTo({ left: now.offsetLeft - 80 }); }, [step]);
  const published = m && m.status !== 'draft';
  const tossed = Boolean(m?.toss?.winner || m?.toss?.status === 'skipped' || f.toss.chose); // nothing left to ask before the start
  const waits = step === 'toss' && !m.toss;
  const show = (k) => { setError(null); setParams({ step: k }, { replace: true }); window.scrollTo(0, 0); };

  /** Each step is saved as it is finished, so a half-made match waits in your matches. */
  async function save(to) {
    const lack = missing(step, f, m);
    if (lack && (to === null || steps.findIndex(([k]) => k === to) > at || published)) { setError(lack); return false; }
    setBusy(true);
    setError(null);
    try {
      const body = lack ? null : bodyOf(step, f);
      if (!m) {
        const made = (await api('/community/matches', { method: 'POST', body })).match;
        setM(made);
        go(`/community/${made.id}/setup?step=${to}`, { replace: true });
        return true;
      }
      if (body) setM({ ...(await api(`/community/matches/${m.id}`, { method: 'PATCH', body })).match, started });
      if (to) show(to);
      return true;
    } catch (e) { setError(e.message.replace(/^(\w+)(\.\d+)*(\.\w+)?: /, '')); return false; } finally { setBusy(false); }
  }
  async function publish() {
    const lacks = STEPS.map(([k, t]) => [t, missing(k, f, m)]).find(([, x]) => x);
    if (lacks) { setError(`${lacks[0]}: ${lacks[1]}`); return; }
    setBusy(true);
    try {
      await api(`/community/matches/${m.id}/publish`, { method: 'POST', body: {} });
      go(f.startsAt || !tossed ? `/community/${m.id}` : `/community/${m.id}/score`, { replace: true });
    } catch (e) { setError(e.message); setBusy(false); }
  }
  const done = async () => { if (step === 'review' || await save(null)) go(params.get('step') === 'toss' && published && tossed ? `/community/${m.id}/score` : `/community/${m.id}`); };

  const Step = { match: MatchStep, teams: TeamsStep, rules: RulesStep, part: PartStep, toss: TossStep, review: Review }[step];
  return (
    <Page className="community setup" title={`${m ? 'Set up' : 'Create'} a match | Krikbuzz Live`}>
      <PageHead title={started ? 'Edit names' : m?.name && published ? 'Edit the match' : 'Create a match'} />
      <nav className="steps" aria-label="Steps" ref={line}>
        <ol>{steps.map(([k, t], i) => <li key={k}><button type="button" aria-current={k === step ? 'step' : undefined} disabled={!m && i > 0} data-done={(m && i < at) || undefined} onClick={() => k !== step && save(k)}><span className="num">{m && i < at ? <Icon name="check" size={16} /> : i + 1}</span><span className="step-name">{t}</span></button></li>)}</ol>
      </nav>
      <form className="form setup-step" noValidate onSubmit={(e) => { e.preventDefault(); if (step === 'review') { if (published) done(); else publish(); } else if (published || at === steps.length - 1) done(); else save(steps[at + 1][0]); }}>
        <div className="step-body">
          <h2>{steps[at][1]}</h2>
          {started && <p className="muted">The match has started, so teams, overs and rules are fixed. A new name shows everywhere, past balls included.</p>}
          <Step f={f} change={change} started={started} show={show} match={m} onMatch={(x) => setM((was) => ({ ...x, started: was.started }))} />
        </div>
        {error && <Problem>{error}</Problem>}
        <div className="setup-foot">
          {at > 0 && <Button size="lg" onClick={() => show(steps[at - 1][0])}>Back</Button>}
          <Button type="submit" className="onward" variant={waits ? 'secondary' : 'primary'} size="lg" busy={busy} disabled={busy}>
            {waits ? 'Decide later' : published ? (step === 'toss' ? 'Done' : 'Save') : step === 'review' ? 'Create the match' : 'Next'}
          </Button>
        </div>
        {m && !started && <Button variant="quiet" size="sm" icon="bin" className="remove" onClick={() => setRemoving(true)}>Delete this match</Button>}
      </form>
      <ConfirmDialog open={removing} title="Delete this match?" action="Delete it" onCancel={() => setRemoving(false)} onConfirm={async () => { setRemoving(false); try { await api(`/community/matches/${m.id}`, { method: 'DELETE' }); go('/community/mine', { replace: true }); } catch (e) { setError(e.message); } }}>
        <p>The teams, rules and links go with it. This can’t be undone.</p>
      </ConfirmDialog>
    </Page>
  );
}

function MatchStep({ f, change }) {
  const team = (i, name) => change({ teams: f.teams.map((t, j) => (j === i ? { ...t, name } : t)) });
  return (
    <>
      <Field label="Match name" value={f.name} maxLength={LONG.name} autoComplete="off" placeholder="Sunday Cup" onChange={(e) => change({ name: e.target.value })} />
      <div className="two">
        <Field label="First team" value={f.teams[0].name} maxLength={LONG.team} autoComplete="off" placeholder="Street Kings" onChange={(e) => team(0, e.target.value)} />
        <Field label="Second team" value={f.teams[1].name} maxLength={LONG.team} autoComplete="off" placeholder="Park XI" onChange={(e) => team(1, e.target.value)} />
      </div>
      <Pick label="Who can watch" columns={2} value={f.visibility} onChange={(visibility) => change({ visibility })} options={[{ id: 'public', text: 'Public', note: 'Anyone can find and watch it' }, { id: 'private', text: 'Private', note: 'Only people you invite' }]} />
      {f.visibility === 'public' && <p className="callout">Anyone will be able to read the players’ names. First names or nicknames are safest, above all for children.</p>}
      <details open={Boolean(f.startsAt || f.city || f.ground || f.description) || undefined}>
        <summary>Time, place and description</summary>
        <div className="form">
          <Field label="Starts at" hint="Leave it empty to start today. Everyone sees it in their own time." type="datetime-local" value={f.startsAt} onChange={(e) => change({ startsAt: e.target.value })} />
          <div className="two">
            <Field label="City" value={f.city} maxLength={LONG.place} autoComplete="off" onChange={(e) => change({ city: e.target.value })} />
            <Field label="Ground" hint="A public place, not a home address." value={f.ground} maxLength={LONG.place} autoComplete="off" onChange={(e) => change({ ground: e.target.value })} />
          </div>
          <Field label="Description" as="textarea" rows={2} value={f.description} maxLength={LONG.description} onChange={(e) => change({ description: e.target.value })} />
        </div>
      </details>
    </>
  );
}

function TeamsStep({ f, change, started }) {
  const { problem, note } = sizes(f);
  const [a, b] = f.teams;
  const set = (i, players) => change({ teams: f.teams.map((t, j) => (j === i ? { ...t, players } : t)) });
  return (
    <>
      {!started && <p className="count" role="status"><b>{a.name || 'First team'} <span className="num">{a.players.length}</span></b> <b>{b.name || 'Second team'} <span className="num">{b.players.length}</span></b> <span className="muted">{a.players.length + b.players.length === 0 ? 'Add the same number of players to each.' : problem ?? note}</span></p>}
      <div className="squads">{f.teams.map((t, i) => <Squad key={i} team={t} fixed={started} onChange={(players) => set(i, players)} onName={(name) => change({ teams: f.teams.map((x, j) => (j === i ? { ...x, name } : x)) })} />)}</div>
    </>
  );
}

function Squad({ team, fixed, onChange, onName }) {
  const [name, setName] = useState('');
  const [pasting, setPasting] = useState(null);
  const { players } = team;
  const room = SIZE.max - players.length;
  const add = (names) => onChange([...players, ...names.map((n) => n.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim().slice(0, LONG.player)).filter(Boolean).slice(0, room).map((n) => ({ id: playerId(), name: n, hand: 'right', keeper: false }))]);
  const set = (id, patch) => onChange(players.map((p) => (p.id === id ? { ...p, ...patch } : patch.keeper ? { ...p, keeper: false } : p)));
  const enter = () => { if (name.trim()) { add([name]); setName(''); } };
  const label = team.name || 'this team';
  return (
    <section className="squad-edit" aria-label={label}>
      {fixed ? <Field label="Team name" value={team.name} maxLength={LONG.team} onChange={(e) => onName(e.target.value)} /> : <h3>{label} <span className="muted num">{players.length}</span></h3>}
      <ol>{players.map((p, i) => (
        <li key={p.id}>
          <span className="num muted" aria-hidden="true">{i + 1}</span>
          <input aria-label={`Player ${i + 1}`} value={p.name} maxLength={LONG.player} autoComplete="off" onChange={(e) => set(p.id, { name: e.target.value })} />
          <button type="button" className="mini" aria-label={`${p.name} bats ${p.hand}-handed. Change`} onClick={() => set(p.id, { hand: p.hand === 'left' ? 'right' : 'left' })}>{p.hand === 'left' ? 'Left' : 'Right'}</button>
          <button type="button" className="mini" aria-pressed={Boolean(p.keeper)} aria-label={`${p.name} keeps wicket`} onClick={() => set(p.id, { keeper: !p.keeper })}>Keeper</button>
          {!fixed && <IconButton icon="close" label={`Remove ${p.name}`} tip={null} onClick={() => onChange(players.filter((x) => x.id !== p.id))} />}
        </li>
      ))}</ol>
      {!fixed && room > 0 && (pasting === null ? (
        <>
          <div className="add-one"><input aria-label={`Add a player to ${label}`} placeholder="Player’s name" value={name} maxLength={LONG.player} autoComplete="off" enterKeyHint="next" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter(); } }} /><Button onClick={enter} disabled={!name.trim()}>Add</Button></div>
          <Button variant="quiet" onClick={() => setPasting('')}>Paste a list</Button>
        </>
      ) : (
        <div className="paste">
          <textarea aria-label={`Names for ${label}`} rows={5} autoFocus placeholder={'One name on each line'} value={pasting} onChange={(e) => setPasting(e.target.value)} />
          <div className="sheet-actions"><Button onClick={() => setPasting(null)}>Cancel</Button><Button variant="primary" disabled={!pasting.trim()} onClick={() => { add(pasting.split(/[\n,;]+/)); setPasting(null); }}>Add them</Button></div>
        </div>
      ))}
    </section>
  );
}

function RulesStep({ f, change }) {
  const r = f.rules;
  const set = (patch) => change({ rules: { ...r, ...patch } });
  const limited = (k, label, hint, first, max) => (
    <>
      <Switch label={label} hint={hint} checked={r[k] !== null} onChange={(on) => set({ [k]: on ? first : null })} />
      {r[k] !== null && <Stepper label={{ maxOvers: 'Overs for each bowler', retireAt: 'Runs', wickets: 'Wickets' }[k]} min={1} max={max} value={r[k]} onChange={(n) => set({ [k]: n === '' ? 1 : n })} />}
    </>
  );
  const side = f.teams[0].players.length;
  return (
    <>
      <Stepper label="Overs in each innings" min={OVERS.min} max={OVERS.max} value={f.overs} onChange={(overs) => change({ overs })} />
      <div className="quick-overs" role="group" aria-label="Usual lengths">{[5, 6, 8, 10, 20].map((n) => <button type="button" className="chip" key={n} aria-pressed={f.overs === n} onClick={() => change({ overs: n })}>{n}</button>)}</div>
      <Switch label="Record where the ball goes" hint="One extra tap after a hit, for the wagon wheel. You can always skip it." checked={f.wheel} onChange={(wheel) => change({ wheel })} />
      <details open={localRules(r).length > 0 || undefined}>
        <summary>Local rules</summary>
        <p className="muted small">The Laws of Cricket apply unless you change something here. Viewers see each change.</p>
        <div className="rule-list">
          <Switch label="Free hit after a no-ball" checked={r.freeHit} onChange={(freeHit) => set({ freeHit })} />
          {limited('maxOvers', 'A limit for each bowler', null, Math.max(1, Math.ceil((f.overs || 5) / 5)), OVERS.max)}
          <Switch label="A bowler can bowl two overs in a row" checked={r.consecutive} onChange={(consecutive) => set({ consecutive })} />
          <Switch label="The last batter bats alone" checked={r.lastAlone} onChange={(lastAlone) => set({ lastAlone })} />
          {limited('retireAt', 'Batters retire at a score', 'You’re reminded when someone gets there', 30, 500)}
          <Switch label="Batters who retired out may come back" checked={r.retiredReturn} onChange={(retiredReturn) => set({ retiredReturn })} />
          {limited('wickets', 'A different number of wickets', side ? `Usually ${side - 1} for ${side} a side` : null, Math.max(1, (side || 11) - 1), side || SIZE.max)}
          <Switch label="Players can be replaced" hint="If both captains agree" checked={r.replacements} onChange={(replacements) => set({ replacements })} />
        </div>
        <p className="muted small">Not possible yet: runners, two innings a side, rain targets, super overs and reviews.</p>
      </details>
    </>
  );
}

function PartStep({ f, change }) {
  const { you } = f;
  return (
    <>
      <Pick label="How will you take part?" columns={2} value={you.plays} onChange={(plays) => change({ you: { plays, playerId: plays ? you.playerId : null } })} options={[{ id: false, text: 'Score only', note: 'I’m not in a team' }, { id: true, text: 'Score and play', note: 'I’m in one of the teams' }]} />
      {you.plays && f.teams.map((t, i) => <Pick key={i} label={t.name} value={you.playerId} onChange={(p) => change({ you: { plays: true, playerId: p } })} options={t.players.map((p) => ({ id: p.id, text: p.name }))} />)}
      <p className="muted small">You’re the match admin either way. You can let someone else score later, for example while you bat.</p>
    </>
  );
}

function Review({ f, show, match }) {
  const rules = localRules(f.rules);
  const who = f.teams.flatMap((t) => t.players).find((p) => p.id === f.you.playerId);
  const rows = [
    ['match', 'Match', <><b>{f.name}</b><br />{f.visibility === 'public' ? 'Public. Anyone can find it and read the players’ names.' : f.visibility === 'private' ? 'Private. Only people you invite can see it.' : missing('match', f)}<br />{f.startsAt ? day(f.startsAt) : 'Starts today'}{(f.ground || f.city) && `, ${[f.ground, f.city].filter(Boolean).join(', ')}`}</>],
    ...f.teams.map((t) => ['teams', t.name || 'Team', <>{t.players.length ? t.players.map((p) => `${p.name}${p.keeper ? ' (keeper)' : ''}${p.hand === 'left' ? ' (left-handed)' : ''}`).join(', ') : 'No players yet'}</>]),
    ['rules', 'Rules', <>{f.overs ? `${plural(f.overs, 'over')} an innings.` : missing('rules', f)} {rules.length ? 'The Laws of Cricket, with these local rules:' : 'The Laws of Cricket, with no local rules.'}{rules.length > 0 && <ul className="rules">{rules.map((r) => <li key={r}>{r}</li>)}</ul>}</>],
    ['part', 'You', <>{f.you.plays === null ? missing('part', f) : f.you.plays ? `Scoring, and playing as ${who?.name ?? '…'}` : 'Scoring only'}</>],
    ['toss', 'Toss', <>{match.toss?.side && match.toss.winner ? `${match.toss.side === 'heads' ? 'Heads' : 'Tails'}. ` : ''}{match.toss?.status === 'skipped' ? 'Skipped. You choose who bats when the match starts.' : tossText(match.toss, match.teams) ?? 'Not yet. You can do it before the first ball.'}</>],
  ];
  const { problem } = sizes(f);
  return (
    <>
      <dl className="review">{rows.map(([k, title, body], i) => <div key={i}><dt>{title}</dt><dd>{body}</dd><Button size="sm" onClick={() => show(k)} aria-label={`Change ${title}`}>Change</Button></div>)}</dl>
      {problem && <Problem>{problem}</Problem>}
    </>
  );
}
