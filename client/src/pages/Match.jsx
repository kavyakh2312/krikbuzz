import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Ask } from '../components/Ask.jsx';
import { Chat } from '../components/Chat.jsx';
import { Feed, LatestBalls, Summary } from '../components/Feed.jsx';
import { Leaderboard, PredictCard, PredictionHistory, usePredictions } from '../components/Predict.jsx';
import { ScoreBar, Scoreboard } from '../components/Scoreboard.jsx';
import { Scorecard } from '../components/Scorecard.jsx';
import { Tabs } from '../components/Tabs.jsx';
import { BoardSkeleton, Boundary, Button, glide, Notice, Page, Skeleton } from '../components/ui.jsx';
import { WicketAlerts } from '../components/WicketAlerts.jsx';
import { useMatch } from '../hooks/useMatch.js';
import { Stage } from '../stage/Stage.jsx';
import { usePresentation } from '../stage/usePresentation.js';
import { mark } from '../utils/match.js';

const Insights = lazy(() => import('../components/Insights.jsx').then((m) => ({ default: m.Insights })));

const TABS = [['live', 'Overview'], ['scorecard', 'Scorecard'], ['commentary', 'Commentary'], ['predict', 'Predict'], ['ask', 'Ask'], ['leaderboard', 'Leaderboard'], ['chat', 'Chat'], ['insights', 'Insights']];
const BESIDE_CHAT = TABS.filter(([k]) => k !== 'chat'); // there is room to keep the chat open all the time
const WIDE = '(min-width: 65rem)';
const UNDER_TABS = 108; // the score bar, the tabs and a little air

function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const q = matchMedia(WIDE);
    const f = () => setWide(q.matches);
    q.addEventListener('change', f);
    return () => q.removeEventListener('change', f);
  }, []);
  return wide;
}

/** Only the moments worth interrupting for; reading out every ball would drown the page. */
function Announcer({ ball }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!ball) return;
    const score = `${ball.score.team} ${ball.score.runs} for ${ball.score.wickets}`;
    if (ball.wicket || ball.boundary) setText(`${mark(ball).label}. ${score}.`);
    else if (ball.overComplete) setText(`End of over ${ball.over}. ${score}.`);
  }, [ball]);
  return <p className="sr" aria-live="polite">{text}</p>;
}

export function MatchPage() {
  const { id } = useParams();
  return <Match key={id} id={id} />;
}

function Match({ id }) {
  const m = useMatch(id);
  const p = usePresentation(m);
  const [params, setParams] = useSearchParams();
  const wide = useWide();
  const tabs = wide ? BESIDE_CHAT : TABS;
  const wanted = params.get('tab');
  const tab = tabs.some(([k]) => k === wanted) ? wanted : 'live';
  const go = useCallback((k) => setParams(k === 'live' ? {} : { tab: k }, { replace: true }), [setParams]);
  const [thread, setThread] = useState([]);
  const total = useRef(null);
  const panel = useRef(null);
  const wasTab = useRef(tab);

  // A new tab starts at its top, even when the last one was scrolled a long way down. If it would
  // open below the screen, as on a phone, it comes up to the middle, with the score still above it.
  useLayoutEffect(() => {
    if (wasTab.current === tab) return;
    wasTab.current = tab;
    if (!panel.current) return;
    const { top } = panel.current.getBoundingClientRect();
    if (top < UNDER_TABS) window.scrollBy({ top: top - UNDER_TABS, behavior: 'instant' });
    else if (top > innerHeight - 200) window.scrollBy({ top: Math.min(top - innerHeight / 2, total.current.getBoundingClientRect().top - 12), behavior: glide() });
  }, [tab]);

  // Points for an over come in as soon as it is bowled. They wait until its last ball has been shown.
  const [settled, setSettled] = useState(null);
  const caughtUp = p.match === m.match;
  useEffect(() => { if (caughtUp) setSettled(m.settled); }, [caughtUp, m.settled]);
  const predictions = usePredictions(m.match, settled);

  const allBalls = useRef(m.balls);
  allBalls.current = m.balls;
  const labelOf = useCallback((seq) => allBalls.current.find((b) => b.seq === seq)?.label, []);

  const { match, balls } = p;
  const last = balls.at(-1);
  const summary = useMemo(() => m.summaries.find((s) => s.seq <= (last?.seq ?? 0)), [m.summaries, last?.seq]);
  const live = m.status === 'live';
  const score = match?.score;
  const title = score ? `${score.short} ${score.runs}/${score.wickets} (${score.overs}) | Krikbuzz Live` : m.error?.status === 404 ? 'Match not found | Krikbuzz Live' : 'Live match | Krikbuzz Live';

  if (!match) {
    return (
      <Page className="match" title={title}>
        {m.error?.status === 404 ? <Notice level="h1" title="There is no match here" action={<Button variant="primary" to="/">See the live matches</Button>}>The address may be wrong, or the match has finished.</Notice>
          : m.error ? <Notice level="h1" title="The match didn’t load" action={<Button variant="primary" onClick={m.retry}>Try again</Button>}>{m.error.message}</Notice>
            : <div className="main-col"><BoardSkeleton /></div>}
      </Page>
    );
  }
  const chat = <Chat matchId={id} messages={m.chat} state={m.chatState} addChat={m.addChat} onRetry={m.retryChat} live={live} />;
  // What fans read follows the stage. Predictions use the live match, so an over locks on time.
  const predict = <PredictCard match={m.match} predictions={predictions} live={live} shown={last} full={tab === 'predict'} />;
  return (
    <Page className="match" title={title}>
      <Announcer ball={last} />
      <ScoreBar total={total} match={match} balls={balls} />
      <div className="main-col">
        <Scoreboard totalRef={total} match={match} balls={balls} status={m.status} viewers={m.viewers} savedAt={m.savedAt} stage={<Boundary><Stage match={match} balls={balls} p={p} /></Boundary>} />
        <Tabs label="Match sections" tabs={tabs} value={tab} onChange={go} panel="panel" />
        <div className="panel" role="tabpanel" id="panel" ref={panel} aria-labelledby={`tab-${tab}`}>
          <Boundary key={tab}>
            {tab === 'live' && (
              <div className="overview">
                {predict}
                <LatestBalls balls={balls} onMore={() => go('commentary')} />
                <div className="overview-more"><Summary summary={summary} loop={match.loop} /><WicketAlerts matchId={id} /></div>
              </div>
            )}
            {tab === 'scorecard' && <Scorecard scorecard={match.scorecard} teams={match.teams} innings={match.innings} />}
            {tab === 'commentary' && <Feed balls={balls} />}
            {tab === 'predict' && <div className="predictions">{predict}<PredictionHistory mine={predictions.mine} loading={predictions.loading} loop={match.loop} /></div>}
            {tab === 'ask' && <Ask matchId={id} thread={thread} setThread={setThread} labelOf={labelOf} />}
            {tab === 'leaderboard' && <Leaderboard matchId={id} live={live} settled={settled} onPredict={() => go('predict')} />}
            {tab === 'insights' && <Suspense fallback={<Skeleton lines={6} label="Loading insights" />}><Insights matchId={id} loop={match.loop} innings={match.innings} format={match.format} teams={match.teams} scorecard={match.scorecard} balls={balls} /></Suspense>}
            {tab === 'chat' && chat}
          </Boundary>
        </div>
      </div>
      {wide && <aside className="beside">{chat}</aside>}
    </Page>
  );
}
