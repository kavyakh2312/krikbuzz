import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Summary } from '../components/Feed.jsx';
import { BigBall, Crest, Icon } from '../components/icons.jsx';
import { Equation, Scoreboard } from '../components/Scoreboard.jsx';
import { BoardSkeleton, Boundary, Button, Notice, Page, Tag } from '../components/ui.jsx';
import { useMatch } from '../hooks/useMatch.js';
import { api } from '../services/api.js';
import { Stage } from '../stage/Stage.jsx';
import { usePresentation } from '../stage/usePresentation.js';

const CommunitySection = lazy(() => import('../community/HomeSection.jsx').then((m) => ({ default: m.CommunitySection })));
const REFRESH = 15_000;

/** The match that isn't featured. A glance is enough here, so it is asked for now and then instead of over a live connection. */
function useOtherMatch(featured) {
  const [match, setMatch] = useState(null);
  useEffect(() => {
    let on = true;
    const load = () => document.visibilityState === 'visible' && api('/matches').then((r) => on && setMatch(r.matches.find((m) => m.id !== featured) ?? null)).catch(() => {});
    load();
    const timer = setInterval(load, REFRESH);
    document.addEventListener('visibilitychange', load);
    return () => { on = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [featured]);
  return match;
}

function OtherMatch({ match }) {
  const { score, teams } = match;
  const team = teams.find((t) => t.id === score.teamId);
  return (
    <section className="other" aria-labelledby="other-title">
      <h2 id="other-title">Also live</h2>
      <article className="match-card">
        <div className="match-card-head"><h3><Link to={`/match/${match.id}`}>{match.title}</Link></h3><Tag tone="live"><span className="lamp" aria-hidden="true" />Live</Tag></div>
        <p className="muted small">{match.format}, {match.venue}</p>
        <p className="match-card-score">
          <span><Crest team={team} />{score.team}</span>
          <span className="num"><b>{score.runs}/{score.wickets}</b> <span className="muted">{score.overs} overs</span></span>
        </p>
        <Equation match={match} />
        <p className="muted small">A quick match, with a ball every two seconds.</p>
      </article>
    </section>
  );
}

const DOORS = [
  ['predict', 'target', 'Call the next over', 'Pick how many runs it goes for. 10 points for the right range, 3 for the one beside it.'],
  ['ask', 'ask', 'Ask the match', 'Top scorer, best over, last wicket: ask in your own words and get the figures.'],
  ['scorecard', 'book', 'Read the scorecard', 'Every batter, bowler and stand. It stays on your device, so it opens without a signal.'],
];

export function HomePage() {
  const m = useMatch('feature');
  const p = usePresentation(m);
  const other = useOtherMatch('feature');
  const lastResult = m.summaries.find((s) => s.innings === 2 && s.seq <= (p.balls.at(-1)?.seq ?? 0));
  return (
    <Page className="home" title="Krikbuzz Live: cricket, ball by ball">
      <div className="hero">
        <h1><span>Every ball.</span> <span>Every moment.</span> <span>Every fan.</span></h1>
        <p>Watch it live, call the next over, and talk about it with everyone watching.</p>
        <BigBall className="hero-ball" />
      </div>
      {m.match ? (
        <Scoreboard match={p.match} balls={p.balls} status={m.status} viewers={m.viewers} savedAt={m.savedAt} heading="h2" to="/match/feature" stage={<Boundary><Stage match={p.match} balls={p.balls} p={p} /></Boundary>}>
          <Button className="open" variant="primary" size="lg" to="/match/feature">Open the match</Button>
        </Scoreboard>
      ) : m.error ? <Notice title="The live match didn’t load" action={<Button variant="primary" onClick={m.retry}>Try again</Button>}>{m.error.message}</Notice> : <BoardSkeleton />}
      <div className="home-more">
        <div className="home-col">
          {other && <OtherMatch match={other} />}
          <Summary summary={lastResult} title="Last result" />
        </div>
        <nav className="doors" aria-labelledby="doors-title">
          <h2 id="doors-title">In the match</h2>
          {DOORS.map(([tab, icon, title, text]) => <Link key={tab} to={`/match/feature?tab=${tab}`}><Icon name={icon} size={24} /><b>{title}</b><Icon name="next" /><span>{text}</span></Link>)}
        </nav>
      </div>
      <Boundary><Suspense fallback={null}><CommunitySection /></Suspense></Boundary>
    </Page>
  );
}
