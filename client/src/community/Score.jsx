import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { ballsLeft, canHaveShot, effective, RuleError } from '../../../shared/community/engine.js';
import { SETTINGS } from '../../../shared/community/settings.js';
import { resultText } from '../../../shared/community/words.js';
import { ConfirmDialog } from '../components/Dialogs.jsx';
import { Crest, Icon } from '../components/icons.jsx';
import { Button, Notice, Page, Problem, Skeleton } from '../components/ui.jsx';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { Balls } from './Balls.jsx';
import { Cards } from './Cards.jsx';
import { useLiveMatch } from './live.js';
import { ballsOf, chase, nameOf, plural, rate, stateOf, teamOf, toBall } from './model.js';
import { Outbox } from './outbox.js';
import { Mark, Pick, Sheet } from './parts.jsx';
import { BallSheet, ExtrasSheet, FiveSheet, LeaveSheet, nextIn, ReplaceSheet, tidy, WicketSheet } from './sheets.jsx';
import { AskWheel } from './Wheel.jsx';

/** Keeps the screen on while scoring, where the browser allows it. */
function useAwake(on) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return undefined;
    let lock;
    let gone = false;
    const ask = async () => { if (document.visibilityState === 'visible') { const l = await navigator.wakeLock.request('screen').catch(() => null); if (gone) l?.release(); else lock = l; } };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); lock?.release(); };
  }, [on]);
}

function useWide(query) {
  const q = useMemo(() => matchMedia(query), [query]);
  return useSyncExternalStore((f) => { q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, () => q.matches);
}

export function ScorePage() {
  const { id } = useParams();
  const { user, askToLogin } = useAuth();
  const last = useRef(user); // a sign-in that runs out must not take the pad away
  if (user) last.current = user;
  if (!last.current) return <Page title="Score a match | Krikbuzz Live"><Notice level="h1" title="Log in to score" action={<Button variant="primary" onClick={() => askToLogin('', 'login')}>Log in</Button>}>Only the match admin and scorers can use the scoring pad.</Notice></Page>;
  return <Pad key={`${id}.${last.current.id}`} id={id} user={last.current} signedIn={Boolean(user)} />;
}

function Pad({ id, user, signedIn }) {
  const [live, v] = useLiveMatch(id, signedIn ? user.id : null);
  const [outbox] = useState(() => new Outbox({ id, live, user: user.id, api }));
  const q = useSyncExternalStore(outbox.subscribe, outbox.snapshot);
  useEffect(() => { outbox.open(); return () => outbox.close(); }, [outbox]);
  useEffect(() => { if (signedIn && v.status === 'live') outbox.again(); }, [outbox, signedIn, v.status]);
  // Once the app is saved on the phone, ask it to keep the files of this page too, so the pad opens without signal.
  useEffect(() => {
    if (!navigator.serviceWorker?.controller) return;
    performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(`${location.origin}/assets/`)).forEach((u) => fetch(u).catch(() => {}));
  }, []);

  const { match } = v;
  const log = useMemo(() => outbox.log(q, v), [outbox, q, v]);
  const state = useMemo(() => {
    if (!match) return null;
    try { return stateOf(match, log); } catch (e) { if (!(e instanceof RuleError)) throw e; return stateOf(match, v.events); }
  }, [match, log, v.events]);

  if (!match) {
    return (
      <Page title="Score a match | Krikbuzz Live">
        {v.error?.status === 404 ? <Notice level="h1" title="There is no match here" action={<Button variant="primary" to="/community">See friendly matches</Button>}>The address may be wrong, or it is a private match.</Notice>
          : v.error ? <Notice level="h1" title="The match didn’t load" action={<Button variant="primary" onClick={() => live.reload()}>Try again</Button>}>{v.error.message}</Notice> : <Skeleton lines={6} label="Loading the scoring pad" />}
      </Page>
    );
  }
  if (!match.you?.scorer) return <Page title="Score a match | Krikbuzz Live"><Notice level="h1" title="You can’t score this match" action={<Button variant="primary" to={`/community/${id}`}>Watch the match</Button>}>Ask the match admin for a scorer link.</Notice></Page>;
  if (match.status === 'draft') return <Page title="Score a match | Krikbuzz Live"><Notice level="h1" title="This match isn’t finished yet" action={<Button variant="primary" to={`/community/${id}/setup`}>Carry on setting it up</Button>}>Add the teams and rules first.</Notice></Page>;
  return <Keys match={match} live={live} v={v} outbox={outbox} q={q} log={log} state={state} />;
}

const vibrate = () => navigator.vibrate?.(12);

function Keys({ match, live, v, outbox, q, log, state }) {
  const [sheet, setSheet] = useState(null);
  const [asking, setAsking] = useState(null); // the ball whose direction is wanted
  const [undone, setUndone] = useState([]);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState('');
  const [taking, setTaking] = useState(false);
  const lastTap = useRef(0);
  const wide = useWide('(min-width: 60rem)');
  const inn = state.innings.at(-1);
  const mine = match.you.scoring;
  const playing = state.status === 'live' && state.needs === null;
  useAwake(['live', 'break'].includes(state.status));

  const close = () => setSheet(null);
  /** Adds events, and says so if they can't have happened. */
  const push = useCallback((...events) => {
    try {
      setError(null);
      return outbox.push(...events);
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      setError(e.message);
      return null;
    }
  }, [outbox]);

  const act = (event) => { if (push(event) !== null) { setUndone([]); setAsking(null); close(); } };

  function score(ball) {
    const now = Date.now();
    if (now - lastTap.current < SETTINGS.doubleTapMs) return; // a second tap straight after the first
    const event = { ...ball, type: 'ball', striker: inn.facing, ...(inn.other && { other: inn.other }), bowler: inn.bowler };
    const seq = push(event);
    if (seq === null) return;
    lastTap.current = now;
    vibrate();
    setUndone([]);
    close();
    const after = stateOf(match, outbox.log());
    const b = after.feed.find((x) => x.seq === seq);
    setAsking(match.wheel && canHaveShot(b) ? seq : null);
    setSaid(`${toBall(b, after, match).commentary.text} ${b.score.runs} for ${b.score.wickets}.`);
  }

  function direct(shot) {
    if (push({ type: 'shot', ball: asking, touch: shot.touch, angle: shot.angle ?? null, sector: shot.sector ?? null, distance: shot.distance ?? null }) !== null) setAsking(null);
  }

  // Undo takes back the last thing that was scored. What it took can be put back.
  const lastEvent = effective(log).findLast((e) => !['shot', 'pause'].includes(e.type));
  function undo() {
    if (!lastEvent) return;
    const { seq, at, revised, ...event } = lastEvent;
    if (push({ type: 'revise', changes: [{ target: seq, event: null }] }) === null) return;
    setUndone([...undone, { seq, event }]);
    setAsking(null);
    setSaid(`Taken back: ${nameIt(event, state)}.`);
  }
  function putBack() {
    const { seq, event } = undone.at(-1);
    if (push({ type: 'revise', changes: [{ target: seq, event }] }) !== null) setUndone(undone.slice(0, -1));
  }
  const revise = (event, shot) => { if (push(event, ...(shot ? [shot] : [])) !== null) { close(); setUndone([]); setAsking(null); setSaid('Score corrected.'); } };

  async function takeOver() {
    setTaking(true);
    try { live.setMatch((await api(`/community/matches/${match.id}/scoring`, { method: 'POST', body: {} })).match); await live.reload(); outbox.again(); } catch (e) { setError(e.message); } finally { setTaking(false); }
  }

  useEffect(() => {
    const onKey = (e) => {
      if (sheet || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !mine || document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'u' && lastEvent) undo();
      if (!playing) return;
      if (/^[0-46]$/.test(k)) score(plain(Number(k)));
      else if (k === '5') setSheet('five');
      else if (k === 'e') setSheet('extras');
      else if (k === 'w') setSheet('wicket');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const balls = useMemo(() => ballsOf(state, match, []), [state, match]);
  const change = (seq) => setSheet({ change: seq });
  const target = asking && state.feed.find((b) => b.seq === asking);
  const retire = playing && match.rules.retireAt && [inn.facing, inn.other].filter(Boolean).find((x) => inn.batters.find((b) => b.id === x)?.runs >= match.rules.retireAt);
  const over = match.endedAt && !match.you.owner;

  const wheel = target && (
    <section className="ask-shot" aria-label="Where did the ball go?">
      <p><span><b>Where did it go?</b> <span className="muted">{nameOf(state, target.striker)}, {target.wicket ? 'out' : target.batRuns ? plural(target.batRuns, 'run') : 'no run'}</span></span><Button size="sm" onClick={() => setAsking(null)}>Skip</Button></p>
      <AskWheel key={asking} hand={state.people[target.striker]?.hand} onPick={direct} />
      {!target.batRuns && !target.wicket && <div className="ask-more"><Button onClick={() => direct({ touch: 'missed' })}>Missed it</Button><Button onClick={() => direct({ touch: 'left' })}>Left alone</Button></div>}
    </section>
  );

  let area;
  if (!mine) {
    area = (
      <div className="pad-panel">
        <h2>{match.scoringBy ? `${match.scoringBy === 'the match admin' ? 'The match admin' : match.scoringBy} is scoring` : 'Nobody is scoring'}</h2>
        <p className="muted">One person scores at a time. If you take over, you start from the last ball they sent.</p>
        <Button variant="primary" size="lg" wide busy={taking} disabled={taking} onClick={takeOver}>Take over the scoring</Button>
      </div>
    );
  } else if (state.needs === 'start') area = <StartInnings key={state.innings.length} match={match} state={state} onStart={act} />;
  else if (state.needs === 'batter') area = <NextBatter state={state} inn={inn} onScore={act} onTimedOut={(player) => act({ type: 'out', how: 'timed out', player })} />;
  else if (state.needs === 'bowler') area = <NextBowler key={inn.overs.length} state={state} inn={inn} onScore={act} onCarry={() => act({ type: 'over', how: 'carry' })} />;
  else if (state.status === 'done') {
    area = (
      <div className="pad-panel">
        <h2>{resultText(state.result, match.teams)}</h2>
        <p className="muted">{over ? 'Only the match admin can correct a finished match.' : 'Undo or change a ball if something is wrong. A day after the match, it is final.'}</p>
        <Button variant="primary" size="lg" wide to={`/community/${match.id}?tab=scorecard`}>See the full scorecard</Button>
      </div>
    );
  } else {
    area = (
      <div className="keys" role="group" aria-label="Score the ball">
        {[0, 1, 2, 3, 4].map((n) => <button type="button" key={n} className={`key k${n}`} aria-label={n === 4 ? 'Four, a boundary' : n ? plural(n, 'run') : 'No run'} onClick={() => score(plain(n))}>{n}</button>)}
        <button type="button" className="key k5" aria-label="Five runs" onClick={() => setSheet('five')}>5</button>
        <button type="button" className="key k6" aria-label="Six, a boundary" onClick={() => score(plain(6))}>6</button>
        <button type="button" className="key text" onClick={() => setSheet('extras')}>Extras</button>
      </div>
    );
  }

  const low = mine && log.length > 0 && (
    <div className={playing ? 'keys low' : 'keys low few'}>
      {playing && <button type="button" className="key text wkt" onClick={() => setSheet('wicket')}>Wicket</button>}
      <button type="button" className="key text" onClick={() => setSheet('more')}>More</button>
      <button type="button" className="key text" disabled={!lastEvent || over} onClick={undo}>Undo</button>
    </div>
  );

  const board = <PadBoard match={match} state={state} status={v.status} balls={balls} compact={Boolean(wheel) && !wide} onBalls={() => setSheet('balls')} onCard={() => setSheet('card')} />;
  return (
    <Page className="pad" title={`Scoring ${match.name} | Krikbuzz Live`}>
      <h1 className="sr">Scoring {match.name}</h1>
      <p className="sr" role="status">{said}</p>
      <div className="pad-left">
        {board}
        {wide && <div className="pad-log"><Balls balls={balls.slice(-60)} filter={false} onChange={mine && !over ? change : undefined} /></div>}
      </div>
      {!wide && wheel}
      <div className="pad-keys">
        {q.problem && <QueueProblem outbox={outbox} q={q} match={match} state={state} onTake={takeOver} onFix={() => setSheet('fix')} />}
        {error && <Problem action={<Button size="sm" variant="quiet" onClick={() => setError(null)}>OK</Button>}>{error}</Problem>}
        {undone.length > 0 && <p className="pad-note"><span>Taken back: {nameIt(undone.at(-1).event, state)}</span><Button size="sm" onClick={putBack}>Put it back</Button></p>}
        {state.paused && playing && <p className="pad-note"><span>Paused. The next ball starts it again.</span><Button size="sm" onClick={() => push({ type: 'pause', on: false })}>Resume</Button></p>}
        {retire && <p className="pad-note"><span>{nameOf(state, retire)} has reached {match.rules.retireAt}.</span><Button size="sm" onClick={() => act({ type: 'out', how: 'retired out', player: retire, ...(nextIn(state).find((n) => n.usual) && { next: nextIn(state).find((n) => n.usual).id }) })}>Retire them</Button></p>}
        {area}
        {low}
        <Sent q={q} v={v} match={match} />
      </div>
      {wide && <div className="pad-wheel">{wheel || <>{match.wheel && <div className="ask-shot idle"><p><b>Where did it go?</b></p><p className="muted">After a ball off the bat, tap the field here.</p></div>}<Cards state={state} match={match} more={false} /></>}</div>}

      {sheet === 'wicket' && <WicketSheet match={match} log={log} state={state} onScore={score} onClose={close} />}
      {sheet?.wicketOn && <WicketSheet match={match} log={log} state={state} start={sheet.wicketOn} onScore={score} onClose={close} />}
      {sheet === 'extras' && <ExtrasSheet teams={match.teams} onScore={score} onWicket={(start) => setSheet({ wicketOn: start })} onPenalty={(to) => act({ type: 'penalty', to, runs: 5, reason: '' })} onClose={close} />}
      {sheet === 'five' && <FiveSheet onScore={score} onOther={() => setSheet('other')} onClose={close} />}
      {sheet === 'other' && <BallSheet title="Another kind of ball" match={match} log={log} state={state} onScore={score} onClose={close} />}
      {sheet?.change && <BallSheet key={sheet.change} match={match} log={log} state={state} change={sheet.change} onScore={revise} onRemove={(seq) => revise({ type: 'revise', changes: [{ target: seq, event: null }] })} onClose={close} />}
      {sheet === 'fix' && <FixSheet outbox={outbox} match={match} onClose={close} />}
      {sheet === 'balls' && <Sheet title="Every ball" className="tall" onClose={close}><Balls balls={balls} onChange={mine && !over ? change : undefined} /></Sheet>}
      {sheet === 'card' && <Sheet title="Scorecard" className="tall" onClose={close}><Cards state={state} match={match} more={false} /></Sheet>}
      {sheet === 'more' && <MoreSheet match={match} state={state} inn={inn} playing={playing} onClose={close} open={setSheet} act={act} score={score} push={push} />}
      {sheet === 'bowler' && <Sheet title="Change the bowler" onClose={close}><Pick label="Who bowls the rest of this over" options={state.bowling.filter((b) => b.id !== inn.bowler).map((b) => ({ id: b.id, text: nameOf(state, b.id), why: b.barred }))} onChange={(player) => act({ type: 'bowler', player })} /></Sheet>}
      {sheet === 'retire' && <LeaveSheet how="retire" match={match} log={log} state={state} onScore={act} onClose={close} />}
      {sheet === 'backing' && <LeaveSheet how="backing" match={match} log={log} state={state} onScore={act} onClose={close} />}
      {sheet === 'replace' && <ReplaceSheet match={match} log={log} state={state} onScore={act} onClose={close} />}
      <ConfirmDialog open={sheet === 'end'} title="End this innings?" action="End the innings" onCancel={close} onConfirm={() => act({ type: 'endInnings', reason: 'declared' })}>
        <p>{inn && `${teamOf(match, inn.batting).name} finish on ${inn.runs}/${inn.wickets}.`} {inn?.n === 1 ? 'The other side bats next.' : 'That ends the match.'}</p>
      </ConfirmDialog>
      <ConfirmDialog open={sheet === 'abandon'} title="Abandon the match?" action="Abandon it" onCancel={close} onConfirm={() => act({ type: 'finish', how: 'abandoned' })}>
        <p>It ends with no result. The score so far is kept, and you can reopen the match for a day.</p>
      </ConfirmDialog>
    </Page>
  );
}

const plain = (n) => (n === 4 || n === 6 ? tidy({ kind: 'valid', off: 'bat', boundary: n }) : n ? tidy({ kind: 'valid', off: 'bat', ran: n }) : { type: 'ball', kind: 'valid' });

/** The thing Undo took back, in a few words. */
function nameIt(e, state) {
  const n = (id) => nameOf(state, id) || 'a player';
  if (e.type === 'ball') return e.wicket ? `${n(e.wicket.out)}’s wicket` : e.kind === 'wide' ? 'a wide' : e.kind === 'noball' ? 'a no-ball' : e.kind === 'dead' ? 'a dead ball' : e.boundary ? `the ${e.boundary === 6 ? 'six' : 'four'}` : e.ran ? plural(e.ran, 'run') : 'a dot ball';
  return { bowler: `${n(e.player)} to bowl`, batter: `${n(e.player)} coming in`, out: `${n(e.player)}, ${e.how}`, start: 'the start of the innings', penalty: '5 penalty runs', over: 'the end of the over', swap: 'swapping the batters', endInnings: 'the end of the innings', finish: 'the end of the match', replace: 'the replacement' }[e.type] ?? 'the last step';
}

function PadBoard({ match, state, status, balls, compact, onBalls, onCard }) {
  const inn = state.innings.at(-1);
  if (!inn) {
    return (
      <>
        <header className="pad-top"><Link to={`/community/${match.id}`} className="icon-btn" aria-label="Back to the match"><Icon name="back" /></Link><b>{match.name}</b></header>
        <div className="pad-sides">
          {match.teams.map((t) => <p key={t.id}><Crest team={t} size="lg" />{t.name}</p>)}
          <p className="muted">{plural(match.overs, 'over')} each</p>
        </div>
      </>
    );
  }
  const c = chase(state, ballsLeft(state));
  const team = teamOf(match, inn.batting);
  const other = state.innings.length === 2 && state.innings[0];
  const recent = balls.filter((b) => b.innings === inn.n);
  const now = inn.current?.n ?? (inn.overs.at(-1)?.n ?? 0) + 1;
  const show = [recent.filter((b) => b.over === now - 1), recent.filter((b) => b.over === now)];
  const bowler = inn.bowlers.find((b) => b.id === (inn.bowler ?? inn.overs.at(-1)?.bowlers.at(-1)));
  return (
    <>
      <header className="pad-top">
        <Link to={`/community/${match.id}`} className="icon-btn" aria-label="Back to the match"><Icon name="back" /></Link>
        <b>{match.name}</b><span className="muted">{inn.n === 1 ? '1st' : '2nd'} innings</span>
        <span className={`state ${status}`}><span className="lamp" aria-hidden="true" />{{ live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline' }[status]}</span>
      </header>
      <div className="pad-score">
        <div><span className="batting"><Crest team={team} size="sm" />{team.name}</span><strong aria-label={`${inn.runs} for ${inn.wickets}`}>{inn.runs}/{inn.wickets}</strong></div>
        <div className="num"><span><b>{inn.score.overs}</b> of {plural(state.overs, 'over')}</span><span>Run rate <b>{rate(inn)}</b></span>{other && <span>{teamOf(match, other.batting).name} <b>{other.runs}</b></span>}</div>
      </div>
      {!compact && c && <p className="pad-need"><b>{c.need} needed from {plural(c.left, 'ball')}</b><span className="muted">{c.rate} an over</span></p>}
      {!compact && (
        <>
          <button type="button" className="pad-crease" onClick={onCard} aria-label="Full figures">
            {[inn.facing, inn.other].filter(Boolean).sort((a, b) => inn.batters.findIndex((x) => x.id === a) - inn.batters.findIndex((x) => x.id === b)).map((id) => { const b = inn.batters.find((x) => x.id === id); return <span key={id}><b className="who">{nameOf(state, id)}</b>{id === inn.facing && <span className="strike" role="img" aria-label="facing" />}<span className="num"><b>{b.runs}</b> <span className="muted">({b.balls})</span></span></span>; })}
            {bowler && <span className="bowling"><b className="who">{nameOf(state, bowler.id)}</b> <span className="muted">{inn.bowler ? 'bowling' : 'bowled'}</span><span className="num"><b>{bowler.wickets}/{bowler.runs}</b> <span className="muted">({bowler.overs})</span></span></span>}
          </button>
          <button type="button" className="pad-balls" onClick={onBalls} aria-label="Every ball, to see or change">
            {show[0].length + show[1].length === 0 ? <span className="muted">No balls yet</span> : show.map((list, i) => <span key={i} data-now={i === 1 || undefined}>{list.slice(-9).map((b) => <Mark key={b.seq} ball={b} />)}</span>)}
            <Icon name="next" size={16} />
          </button>
        </>
      )}
    </>
  );
}

/** What has reached the server, and what hasn't. */
function Sent({ q, v, match }) {
  const n = q.items.length;
  const confirmed = useMemo(() => {
    if (!n) return null;
    try { const inn = stateOf(match, v.events.filter((e) => e.seq <= q.base)).innings.at(-1); return inn && `${inn.runs}/${inn.wickets}`; } catch { return null; }
  }, [n, q.base, v.events, match]);
  if (!n) return <p className="sent"><Icon name="check" size={16} />{v.status === 'live' ? 'All balls sent' : 'All balls sent. No signal now, but you can keep scoring'}</p>;
  if (q.sending && !q.stuck) return <p className="sent"><span className="spinner" aria-hidden="true" />Sending {plural(n, 'step')}</p>;
  return <p className="sent waiting" role="status"><Icon name="alert" size={16} />{n} waiting{q.problem ? '' : ' for signal'}. {confirmed && `Sent so far: ${confirmed}. `}They are kept on this phone.</p>;
}

function QueueProblem({ outbox, q, match, state, onTake, onFix }) {
  const { kind, message } = q.problem;
  const { askToLogin } = useAuth();
  const n = q.items.length;
  const { refused } = outbox;
  const text = {
    login: `Log in again to send ${plural(n, 'waiting step')}. Nothing is lost.`,
    taken: `Someone else took over the scoring. ${n} not sent from this phone.`,
    moved: `The score moved on while ${plural(n, 'step was', 'steps were')} waiting here.`,
    removed: `You can’t score this match any more. ${n} not sent.`,
    refused: `${refused ? `${cap(nameIt(refused.event, state))} wasn’t accepted. ` : ''}${message}${n > 1 ? ` ${n - 1} more wait behind it.` : ''}`,
  }[kind];
  return (
    <div className="queue-problem">
      <Problem>{text}</Problem>
      <div className="sheet-actions">
        {kind === 'login' && <Button variant="primary" onClick={() => askToLogin('Log in to send the balls waiting on this phone.', 'login')}>Log in</Button>}
        {kind === 'taken' && <Button variant="primary" onClick={onTake}>Take it back</Button>}
        {kind === 'moved' && <Button variant="primary" onClick={() => outbox.addAfter()}>Add mine after it</Button>}
        {kind === 'refused' && refused?.event.type === 'ball' && match && <Button variant="primary" onClick={onFix}>Fix it</Button>}
        {kind === 'refused' && <Button onClick={() => outbox.dropRefused()}>Leave it out</Button>}
        {kind !== 'login' && <Button variant="danger" onClick={() => outbox.dropAll()}>Drop {n > 1 ? `all ${n}` : 'it'}</Button>}
      </div>
    </div>
  );
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** The refused ball, opened against the score as it stood just before it. */
function FixSheet({ outbox, match, onClose }) {
  const { base, items, problem } = outbox.view;
  const log = outbox.log({ base, items: items.slice(0, problem?.at ?? 0) }).filter((e) => e.seq <= base + (problem?.at ?? 0));
  const state = stateOf(match, log);
  const inn = state.innings.at(-1);
  if (!inn || state.needs) return <Sheet title="Fix the ball" onClose={onClose}><p>The match isn’t waiting for a ball at this point. Leave this one out, then carry on.</p></Sheet>;
  return <BallSheet title="Fix the ball" match={match} log={log} state={state} onClose={onClose} onScore={(event) => { outbox.fixRefused(event); onClose(); }} />;
}

function StartInnings({ match, state, onStart }) {
  const second = state.innings.length === 1;
  const first = state.innings[0];
  const { toss } = match;
  const other = (id) => match.teams.find((t) => t.id !== id).id;
  const [chosen, setChosen] = useState(null); // who bats, when there was no toss to say so
  const open = !second && toss?.status === 'skipped';
  const bats = second ? first.bowling : open ? chosen : toss?.winner && (toss.chose === 'bat' ? toss.winner : other(toss.winner));
  const team = bats && teamOf(match, bats);
  const field = bats && teamOf(match, other(bats));
  const [openers, setOpeners] = useState([]);
  const [bowler, setBowler] = useState(null);
  const side = open && <Pick label="Who bats first?" columns={2} value={chosen} onChange={(id) => { setChosen(id); setOpeners([]); setBowler(null); }} options={match.teams.map((t) => ({ id: t.id, text: t.name }))} />;
  if (open && !team) return <div className="pad-panel start"><h2>There was no toss</h2>{side}</div>;
  if (!team) return <div className="pad-panel"><h2>{toss?.side ? 'Who won the toss?' : 'The toss comes first'}</h2><p className="muted">{toss?.side ? `The coin landed on ${toss.side}. Say who won, and who bats first.` : 'Toss the coin, or skip it and choose who bats.'}</p>{match.you.owner ? <Button variant="primary" size="lg" wide to={`/community/${match.id}/setup?step=toss`}>Go to the toss</Button> : <p>Ask the match admin to do it.</p>}</div>;
  const pick = (id) => setOpeners(openers.includes(id) ? openers.filter((x) => x !== id) : [...openers, id].slice(-2));
  const ready = openers.length === 2 && bowler;
  const list = (t) => Object.values(state.people).filter((p) => p.team === t.id && !p.gone);
  return (
    <div className="pad-panel start">
      <h2>{second ? `${team.name} need ${state.target} to win` : `${team.name} bat first`}</h2>
      {side}
      {second && <p className="muted">{teamOf(match, first.batting).name} made {first.runs}/{first.wickets} in {first.score.overs} overs. There are {plural(state.overs * 6, 'ball')} to get them.</p>}
      <Pick label="Two openers. The first you choose faces first" many value={openers} onChange={(l) => pick(l.find((x) => !openers.includes(x)) ?? openers.find((x) => !l.includes(x)))} options={list(team).filter((p) => !p.cannotBat).map((p) => ({ id: p.id, text: p.name, note: openers[0] === p.id ? 'faces first' : openers[1] === p.id ? 'other end' : undefined }))} />
      <Pick label={`First bowler for ${field.name}`} value={bowler} onChange={setBowler} options={list(field).map((p) => ({ id: p.id, text: p.name }))} />
      <Button variant="primary" size="lg" wide disabled={!ready} onClick={() => onStart({ type: 'start', openers, bowler, ...(open && { bats }) })}>{second ? 'Start the second innings' : 'Start the match'}</Button>
    </div>
  );
}

function NextBatter({ state, inn, onScore, onTimedOut }) {
  const list = nextIn(state);
  return (
    <div className="pad-panel">
      <h2>Who comes in next?</h2>
      <Pick label={`${inn.facing ? 'At the bowler’s end' : 'Facing the next ball'}`} options={[...list, { id: 'none', text: 'Nobody', note: 'ends the innings' }]} onChange={(player) => onScore({ type: 'batter', player, ...(list.find((n) => n.id === player)?.ask && { agreed: true }) })} />
      {list.length > 0 && <details><summary>Someone was timed out</summary><Pick label="Given out for coming in too late" options={list} onChange={onTimedOut} /></details>}
    </div>
  );
}

function NextBowler({ state, inn, onScore, onCarry }) {
  const last = inn.overs.at(-1);
  const usual = state.likely;
  return (
    <div className="pad-panel">
      <h2>End of over {last.n}: {plural(last.runs, 'run')}{last.wickets ? `, ${plural(last.wickets, 'wicket')}` : ''}</h2>
      {usual && <Button variant="primary" size="lg" wide onClick={() => onScore({ type: 'bowler', player: usual })}>{nameOf(state, usual)} to bowl</Button>}
      <Pick label={usual ? 'Or someone else' : 'Who bowls next?'} options={state.bowling.filter((b) => b.id !== usual).map((b) => { const f = inn.bowlers.find((x) => x.id === b.id); return { id: b.id, text: nameOf(state, b.id), note: f && `${f.wickets}/${f.runs} (${f.overs})`, why: b.barred && 'just bowled' && (/last over/.test(b.barred) ? 'bowled the last over' : 'has bowled the most allowed') }; })} onChange={(player) => onScore({ type: 'bowler', player })} />
      <Button variant="quiet" onClick={onCarry}>The umpire says the over isn’t finished</Button>
    </div>
  );
}

function MoreSheet({ match, state, inn, playing, open, act, score, push, onClose }) {
  const canCarry = state.needs === 'bowler' || inn?.ended === 'overs';
  const items = [
    playing && ['Another kind of ball', 'All-run four, overthrows, short runs, dead ball', () => open('other')],
    playing && ['Dead ball', 'It doesn’t count', () => score({ kind: 'dead' })],
    playing && inn.other && ['Swap the batters', `${nameOf(state, inn.other)} faces instead of ${nameOf(state, inn.facing)}`, () => act({ type: 'swap' })],
    playing && ['Change the bowler', 'In the middle of an over', () => open('bowler')],
    playing && ['Retire a batter', 'Hurt, or by choice', () => open('retire')],
    playing && inn.other && ['Run out before the ball', 'The batter at the bowler’s end left too early', () => open('backing')],
    match.rules.replacements && state.status !== 'done' && ['Replace a player', 'If both captains agree', () => open('replace')],
    playing && inn.current?.valid > 0 && ['End the over now', `After ${plural(inn.current.valid, 'ball')}, if the umpire called it`, () => act({ type: 'over', how: 'end' })],
    canCarry && ['Carry the over on', 'The umpire says it isn’t finished', () => act({ type: 'over', how: 'carry' })],
    state.status === 'live' && !state.paused && ['Pause', 'For rain, drinks or a lost ball', () => { push({ type: 'pause', on: true }); onClose(); }],
    state.status === 'live' && ['End the innings', 'Closed early', () => open('end')],
    state.status !== 'done' && state.innings.length > 0 && match.you.owner && ['Abandon the match', 'It ends with no result', () => open('abandon')],
  ].filter(Boolean);
  return (
    <Sheet title="More" onClose={onClose}>
      <div className="menu-list">
        {items.map(([t, note, go]) => <button type="button" key={t} onClick={go}><b>{t}</b><small>{note}</small></button>)}
        {match.you.owner && <Link to={`/community/${match.id}?tab=details`}><b>Hand over the scoring</b><small>Send a scorer link, or let another scorer take over</small></Link>}
      </div>
    </Sheet>
  );
}
