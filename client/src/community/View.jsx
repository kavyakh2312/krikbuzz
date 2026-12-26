import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { localRules } from '../../../shared/community/settings.js';
import { resultText, tossText } from '../../../shared/community/words.js';
import { Crest, Icon } from '../components/icons.jsx';
import { Total } from '../components/Scoreboard.jsx';
import { Tabs } from '../components/Tabs.jsx';
import { BoardSkeleton, Boundary, Button, Notice, OverStrip, Page, Problem, Skeleton } from '../components/ui.jsx';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { Stage } from '../stage/Stage.jsx';
import { usePresentation } from '../stage/usePresentation.js';
import { Balls } from './Balls.jsx';
import { Cards } from './Cards.jsx';
import { useLiveMatch } from './live.js';
import { chase, clock, day, nameOf, plural, rate, teamOf } from './model.js';
import { Friendly, Mark, share } from './parts.jsx';
import { idleFor, sceneFor, wordsFor } from './scene.js';
import { ballsLeft, BEFORE, headline, useAnnounce, useWatch } from './watch.js';
import { WheelPanel } from './Wheel.jsx';

const People = lazy(() => import('./People.jsx').then((m) => ({ default: m.People })));
const TABS = [['live', 'Overview'], ['scorecard', 'Scorecard'], ['commentary', 'Commentary'], ['wheel', 'Wagon wheel'], ['ask', 'Ask'], ['details', 'Details']];
const LABEL = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline' };
const OPTIONS = { build: sceneFor, callFor: wordsFor };

export function ViewPage() {
  const { id } = useParams();
  const { user } = useAuth();
  return <View key={id} id={id} user={user} />;
}

function View({ id, user }) {
  const [live, v] = useLiveMatch(id, user?.id);
  const w = useWatch(v);
  if (w.match) return <Watching id={id} live={live} v={v} w={w} />;
  return (
    <Page className="match" title={v.error?.status === 404 ? 'Match not found | Krikbuzz Live' : 'Friendly match | Krikbuzz Live'}>
      {v.error?.status === 404 ? <NotHere signedIn={Boolean(user)} />
        : v.error ? <Notice level="h1" title="The match didn’t load" action={<Button variant="primary" onClick={() => live.reload()}>Try again</Button>}>{v.error.message}</Notice>
          : <div className="main-col"><BoardSkeleton /></div>}
    </Page>
  );
}

function NotHere({ signedIn }) {
  const { askToLogin } = useAuth();
  return (
    <Notice level="h1" title="There is no match here" action={<Button variant="primary" to="/community">See friendly matches</Button>}>
      The address may be wrong, or the match is private. {signedIn ? 'Ask whoever runs it for an invitation link.' : <>If you were invited, <button type="button" className="link" onClick={() => askToLogin('', 'login')}>log in</button> first.</>}
    </Notice>
  );
}

function Watching({ id, live, v, w }) {
  const { match } = v;
  const p = usePresentation(w, OPTIONS);
  const [params, setParams] = useSearchParams();
  const wanted = params.get('tab');
  const tab = TABS.some(([k]) => k === wanted) ? wanted : 'live';
  const go = useCallback((k) => setParams(k === 'live' ? {} : { tab: k }, { replace: true }), [setParams]);
  const panel = useRef(null);
  const wasTab = useRef(tab);
  useLayoutEffect(() => {
    if (wasTab.current === tab) return;
    wasTab.current = tab;
    const { top } = panel.current.getBoundingClientRect();
    if (top < 60 || top > innerHeight - 200) window.scrollBy({ top: top - Math.min(innerHeight / 2, 300), behavior: 'instant' });
  }, [tab]);
  const { state } = p.match;
  const { balls } = p;
  const last = balls.at(-1);
  const inn = state.innings.at(-1);
  // Between balls the ground shows this match's own side, and the batter facing next.
  const side = Math.min(11, state.size);
  const left = state.people[inn?.facing]?.hand === 'left';
  useLayoutEffect(() => { p.controller.idle = idleFor({ side, left }); }, [p.controller, side, left]);
  // Nothing bowled yet: the first ball will be news, not history.
  const none = !w.balls.length;
  useLayoutEffect(() => { if (none && !p.controller.view.shown) p.controller.settle(BEFORE); }, [p.controller, none]);
  const said = useAnnounce(last, w.corrections, v.from);
  const live_ = match.status === 'live';
  const { you } = match;
  return (
    <Page className="match" title={`${headline(match, state)} | Krikbuzz Live`}>
      <p className="sr" aria-live="polite">{said}</p>
      <div className="main-col">
        <section className="board-box friendly-board" aria-label="Scoreboard">
          <div className="board">
            <div className="board-id">
              <p className="friendly-top"><Friendly />{v.savedAt && <span className="muted small">Saved at {clock(v.savedAt)}</span>}</p>
              <h1>{match.name}</h1>
              <p className="muted small">{[plural(match.overs, 'over'), `${state.size} a side`, [match.ground, match.city].filter(Boolean).join(', ')].filter(Boolean).join('. ')}</p>
            </div>
            <Boundary><Stage match={p.match} balls={balls} p={p} /></Boundary>
            <p className={`status ${live_ && !match.quiet ? v.status : 'over'}`}><span className="state" role="status">{live_ && !match.quiet && <span className="lamp" aria-hidden="true" />}{match.status === 'completed' ? 'Completed' : match.status === 'upcoming' ? 'Upcoming' : state.paused ? 'Paused' : match.quiet ? `No ball since ${day(match.quiet)}` : LABEL[v.status]}</span></p>
            <div className="board-score">
              {inn ? (
                <>
                  <p className="batting"><Crest team={teamOf(match, inn.batting)} />{teamOf(match, inn.batting).name}</p>
                  <Total score={inn} />
                  <dl className="rates">
                    <div><dt>Overs</dt><dd>{inn.score.overs}</dd></div>
                    <div><dt>Run rate</dt><dd>{rate(inn)}</dd></div>
                    {chase(state, ballsLeft(state))?.rate && <div><dt>Required</dt><dd>{chase(state, ballsLeft(state)).rate}</dd></div>}
                  </dl>
                </>
              ) : <div className="versus">{match.teams.map((t) => <p key={t.id}><Crest team={t} size="lg" />{t.name}</p>)}</div>}
              <Position match={match} state={state} />
            </div>
            <Crease state={state} inn={inn} />
            <Rail balls={balls.filter((b) => b.innings === inn?.n)} inn={inn} />
            {inn && <OverStrip overs={inn.overs} total={state.overs} color={teamOf(match, inn.batting).color} />}
          </div>
        </section>
        <div className="match-actions">
          {you.scorer && match.status !== 'draft' && <Button variant="primary" to={`/community/${id}/score`}>{match.status === 'completed' ? 'Correct the score' : you.scoring || !match.scoringBy ? 'Score this match' : 'Scoring pad'}</Button>}
          {you.owner && match.status !== 'completed' && <Button to={`/community/${id}/setup`}>{match.seq ? 'Edit names' : 'Edit'}</Button>}
          <Button icon="share" onClick={() => share({ title: match.name, text: `${headline(match, state)}. Follow it live.`, url: `${location.origin}/community/${id}` })}>Share</Button>
        </div>
        {v.error && v.status !== 'live' && <Problem>The connection dropped. The score catches up by itself when it is back.</Problem>}
        <Tabs label="Match sections" tabs={TABS} value={tab} onChange={go} panel="panel" />
        <div className="panel" role="tabpanel" id="panel" ref={panel} aria-labelledby={`tab-${tab}`}>
          <Boundary key={tab}>
            {tab === 'live' && <Overview match={match} state={state} balls={balls} go={go} />}
            {tab === 'scorecard' && <Cards state={state} match={match} />}
            {tab === 'commentary' && <Balls balls={balls} />}
            {tab === 'wheel' && <WheelPanel state={state} match={match} />}
            {tab === 'ask' && <Ask id={id} />}
            {tab === 'details' && <Details match={match} live={live} state={state} />}
          </Boundary>
        </div>
      </div>
      <aside className={`beside friendly-beside${tab === 'live' ? '' : ' wide-only'}`}>{tab === 'scorecard' ? <WheelPanel state={state} match={match} /> : <Cards state={state} match={match} more={false} />}</aside>
    </Page>
  );
}

function Position({ match, state }) {
  const inn = state.innings.at(-1);
  if (state.result) return <p className="equation"><b>{resultText(state.result, match.teams)}.</b></p>;
  if (!inn) return <p className="equation"><b>{match.startsAt ? day(match.startsAt) : 'Not started yet'}</b> {match.toss && <span className="muted">{tossText(match.toss, match.teams)}</span>}</p>;
  const c = chase(state, ballsLeft(state));
  if (c) return <p className="equation"><b>{c.need} needed from {plural(c.left, 'ball')}</b> <span className="muted num">{teamOf(match, state.innings[0].batting).name} {state.innings[0].runs}/{state.innings[0].wickets}</span></p>;
  if (inn.ended) return <p className="equation"><b>{teamOf(match, inn.bowling).name} need {state.target} to win.</b></p>;
  return <p className="equation muted">First innings. {teamOf(match, inn.bowling).name} bat next.</p>;
}

function Crease({ state, inn }) {
  if (!inn || inn.ended) return null;
  const bats = inn.batters.filter((b) => b.id === inn.facing || b.id === inn.other);
  const bowler = inn.bowlers.find((b) => b.id === (inn.bowler ?? inn.overs.at(-1)?.bowlers.at(-1)));
  return (
    <div className="crease">
      <ul aria-label="Batting now">{bats.map((b) => <li key={b.id}><span className="who">{nameOf(state, b.id)}{b.id === inn.facing && <span className="strike" role="img" aria-label="on strike" />}</span><span className="num"><b>{b.runs}</b> <span className="muted">({b.balls})</span></span></li>)}</ul>
      <ul aria-label="Bowling now">{bowler && <li><span className="who">{nameOf(state, bowler.id)}</span><span className="num"><b>{bowler.wickets}/{bowler.runs}</b> <span className="muted">({bowler.overs})</span></span></li>}</ul>
    </div>
  );
}

function Rail({ balls, inn }) {
  const last = balls.at(-1);
  if (!last) return <div className="rail"><p className="muted">The balls of each over show here.</p></div>;
  const over = balls.filter((b) => b.over === last.over);
  const left = inn.current || !inn.overs.at(-1)?.done ? Math.max(0, 6 - over.filter((b) => b.kind === 'legal').length) : 0;
  return (
    <div className="rail">
      <p><b>Over {last.over}</b><span className="muted num">{plural(over.reduce((n, b) => n + (b.type === 'ball' ? b.runs : 0), 0), 'run')}</span></p>
      <ol aria-label={`Balls in over ${last.over}`}>
        {over.map((b) => <li key={b.seq}><Mark ball={b} fresh={b === last} /></li>)}
        {Array.from({ length: inn.ended ? 0 : left }, (_, i) => <li key={`e${i}`} aria-hidden="true"><span className="ball empty" /></li>)}
      </ol>
    </div>
  );
}

function Overview({ match, state, balls, go }) {
  if (!state.innings.length) return <Squads match={match} state={state} />;
  const first = state.innings[0];
  return (
    <div className="friendly-overview">
      {first.ended && <Best state={state} match={match} inn={state.status === 'done' && state.innings[1] ? state.innings[1] : first} />}
      <section aria-label="Latest balls">
        <div className="row-head"><h2>Latest balls</h2><Button variant="quiet" onClick={() => go('commentary')}>All commentary<Icon name="next" /></Button></div>
        <Balls balls={balls.slice(-6)} filter={false} />
      </section>
    </div>
  );
}

/** What a finished innings came to. */
function Best({ state, match, inn }) {
  const bat = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  return (
    <section className="summary" aria-label="Innings summary">
      <h2>{teamOf(match, inn.batting).name}, {inn.runs}/{inn.wickets} in {inn.score.overs} overs</h2>
      <ul>
        <li>{nameOf(state, bat.id)} made {bat.runs} from {plural(bat.balls, 'ball')}</li>
        {bowl && <li>{nameOf(state, bowl.id)} took {plural(bowl.wickets, 'wicket')} for {bowl.runs}</li>}
      </ul>
    </section>
  );
}

function Squads({ match, state }) {
  return (
    <div className="pair">{match.teams.map((t) => (
      <section key={t.id} aria-label={t.name}>
        <h2 className="squad-name"><Crest team={t} />{t.name}</h2>
        <ul className="squad">{Object.values(state.people).filter((p) => p.team === t.id && !p.gone).map((p) => <li key={p.id}>{p.name}{p.keeper && <span className="muted"> keeper</span>}{p.hand === 'left' && <span className="muted"> left-handed</span>}</li>)}</ul>
      </section>
    ))}</div>
  );
}

const IDEAS = ['What is the score?', 'Who has the most runs?', 'Best bowler?', 'Who was the last wicket?', 'How many extras?', 'Best partnership?'];
function Ask({ id }) {
  const { user, askToLogin } = useAuth();
  const [text, setText] = useState('');
  const [thread, setThread] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function ask(question) {
    if (!user) { askToLogin('Log in to ask about the match.'); return; }
    if (!question.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/community/matches/${id}/ask`, { method: 'POST', body: { question } });
      setThread((t) => [{ question, ...r }, ...t].slice(0, 20));
      setText('');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return (
    <section className="ask" aria-labelledby="ask-title">
      <div><h2 id="ask-title">Ask the match</h2><p className="muted">Answers come only from what was scored in this match.</p></div>
      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <div className="ask-box"><input aria-label="Your question" placeholder="Who has the most runs?" value={text} maxLength={300} autoComplete="off" onChange={(e) => setText(e.target.value)} /></div>
        <Button type="submit" variant="primary" size="lg" busy={busy} disabled={busy}>Ask</Button>
      </form>
      <div className="ideas" role="group" aria-label="Ideas">{IDEAS.map((q) => <button type="button" className="chip" key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}</div>
      {error && <Problem>{error}</Problem>}

      <ol className="answers" aria-live="polite">{thread.map((a, i) => <li key={thread.length - i} className={`answer${a.answered ? '' : ' refused'}`}><p className="question">{a.question}</p><p className="answer-text">{a.answer}</p></li>)}</ol>
    </section>
  );
}

function Details({ match, live, state }) {
  const rules = localRules(match.rules);
  const { user, askToLogin } = useAuth();
  const [reporting, setReporting] = useState(null);
  async function report(e) {
    e.preventDefault();
    const reason = new FormData(e.currentTarget).get('reason');
    try { await api(`/community/matches/${match.id}/report`, { method: 'POST', body: { reason } }); setReporting('sent'); } catch (err) { setReporting({ error: err.message }); }
  }
  return (
    <div className="details">
      <section aria-label="Match facts"><dl className="facts">
        <div><dt>Status</dt><dd>{{ upcoming: 'Upcoming', live: 'Live', completed: 'Completed', draft: 'Not finished' }[match.status]}</dd></div>
        {match.startsAt && <div><dt>Starts</dt><dd>{day(match.startsAt)}</dd></div>}
        <div><dt>Length</dt><dd>{plural(match.overs, 'over')} an innings, {state.size} a side</dd></div>
        <div><dt>Toss</dt><dd>{match.toss?.status === 'skipped' ? 'Skipped' : <>{match.toss?.side && match.toss.winner && `${match.toss.side === 'heads' ? 'Heads' : 'Tails'}. `}{tossText(match.toss, match.teams) ?? 'Not yet'}</>}</dd></div>
        {(match.city || match.ground) && <div><dt>Where</dt><dd>{[match.ground, match.city].filter(Boolean).join(', ')}</dd></div>}
        <div><dt>Who can watch</dt><dd>{match.visibility === 'public' ? 'Anyone' : 'Only people invited'}</dd></div>
      </dl>
      {match.description && <p className="about">{match.description}</p>}</section>
      <section aria-label="Rules"><h2>Rules</h2>{rules.length ? <><p className="muted">The Laws of Cricket, with these local rules:</p><ul className="rules">{rules.map((r) => <li key={r}>{r}</li>)}</ul></> : <p className="muted">The Laws of Cricket, with no local rules.</p>}</section>
      <Squads match={match} state={state} />
      {match.you.owner && <Suspense fallback={<Skeleton lines={3} />}><People match={match} onMatch={(m) => live.setMatch(m)} /></Suspense>}
      {match.visibility === 'public' && !match.you.owner && (
        <section aria-label="Report this match">
          {reporting === 'sent' ? <p role="status">Thank you. A site admin will look at it.</p> : reporting ? (
            <form className="form" onSubmit={report}><div className="field"><label htmlFor="why">What is wrong with this match?</label><input id="why" name="reason" required maxLength={200} autoFocus /></div>{reporting.error && <Problem>{reporting.error}</Problem>}<Button type="submit">Send the report</Button></form>
          ) : <Button variant="quiet" onClick={() => (user ? setReporting({}) : askToLogin('Log in to report a match.', 'login'))}>Report this match</Button>}
        </section>
      )}
    </div>
  );
}
