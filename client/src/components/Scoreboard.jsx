import { memo, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { overs, plural, surname } from '../utils/match.js';
import { Crest, Icon } from './icons.jsx';
import { BallMark, glide, OverStrip, Roll } from './ui.jsx';

const LABEL = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline' };
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Only the state of the connection is announced. The number watching changes too often to read out. */
function LiveStatus({ status, viewers, savedAt }) {
  const note = status === 'live' ? viewers > 0 && `${viewers.toLocaleString()} watching`
    : savedAt ? `Saved at ${clock(savedAt)}`
      : (status === 'offline' || status === 'reconnecting') && 'Will catch up';
  return (
    <p className={`status ${status}`}>
      <span className="state" role="status"><span className="lamp" aria-hidden="true" />{LABEL[status]}</span>
      {note && <span className="muted num">{note}</span>}
    </p>
  );
}

/** The over in progress: six places that fill as balls land. Extra balls squeeze in, so nothing moves down. */
function OverRail({ balls }) {
  const last = balls.at(-1);
  if (!last) return <div className="rail" />;
  const over = balls.filter((b) => b.loop === last.loop && b.innings === last.innings && b.over === last.over);
  const left = last.overComplete || last.inningsComplete ? 0 : 6 - over.filter((b) => b.kind === 'legal').length;
  return (
    <div className="rail">
      <p><b>Over {last.over}</b><span className="muted num">{plural(last.overRuns, 'run')}</span></p>
      <ol aria-label={`Balls in over ${last.over}`}>
        {over.map((b) => <li key={b.seq}><BallMark ball={b} fresh={b === last} /></li>)}
        {Array.from({ length: left }, (_, i) => <li key={`e${i}`} aria-hidden="true"><span className="ball empty" /></li>)}
      </ol>
    </div>
  );
}

/** Who is in and who is bowling, a line each. The scorecard has the full figures. */
const AtCrease = memo(function AtCrease({ card, crease, bowlerId }) {
  if (!card) return <div className="crease" />;
  const { strikerId, nonStrikerId } = crease;
  // In the order they came in, so the names stay put when the strike changes.
  const bats = card.batters.filter((b) => !b.out && (b.id === strikerId || b.id === nonStrikerId));
  const bowler = card.bowlers.find((b) => b.id === bowlerId);
  return (
    <div className="crease">
      <ul aria-label="Batting now">{bats.map((b) => <li key={b.id}><span className="who">{surname(b.name)}{b.id === strikerId && <span className="strike" role="img" aria-label="on strike" />}</span><span className="num"><b>{b.runs}</b> <span className="muted">({b.balls})</span></span></li>)}</ul>
      <ul aria-label="Bowling now">{bowler && <li><span className="who">{surname(bowler.name)}</span><span className="num"><b>{bowler.wickets}/{bowler.runs}</b> <span className="muted">({overs(bowler.balls)})</span></span></li>}</ul>
    </div>
  );
});

export function Total({ score, ref }) {
  return (
    <p className="total" ref={ref}>
      <span className="sr">{score.runs} for {score.wickets}</span>
      <span aria-hidden="true" style={{ '--digits': `${score.runs}${score.wickets}`.length }}><Roll value={score.runs} /><span className="slash">/</span><Roll value={score.wickets} /></span>
    </p>
  );
}

/** What the batting side is trying to do, in one line. */
export function Equation({ match }) {
  const { score, firstInnings, teams, result } = match;
  const other = teams.find((t) => t.id !== score.teamId);
  if (result) return <p className="equation"><b>{result.text}.</b> <span className="muted soon">Next match soon</span></p>;
  if (firstInnings) return <p className="equation"><b>{score.required} needed from {plural(score.ballsLeft, 'ball')}</b> <span className="muted num"><abbr title={firstInnings.team}>{firstInnings.short}</abbr> {firstInnings.runs}/{firstInnings.wickets}</span></p>;
  if (match.scorecard?.some((c) => c.number === 1 && c.ended)) return <p className="equation"><b>{other.name} need {score.runs + 1} to win.</b></p>;
  return <p className="equation muted">First innings. {other.name} bat next.</p>;
}

/** Both sides by name, each with its badge. Read out as one title. */
const Sides = ({ title, teams }) => (
  <>
    <span className="sr">{title}</span>
    <span className="sides" aria-hidden="true">{teams.map((t, i) => <span key={t.id}>{i > 0 && <i>v</i>}<Crest team={t} size="sm" />{t.name}</span>)}</span>
  </>
);

/** `to` makes the whole board open the match. The animation's own buttons sit above that link. */
export function Scoreboard({ match, balls, status, viewers, savedAt, stage, to, heading: Heading = 'h1', totalRef, children }) {
  const { score, teams, result } = match;
  const team = teams.find((t) => t.id === score.teamId);
  const card = match.scorecard.find((c) => c.number === match.innings);
  const sides = <Sides title={match.title} teams={teams} />;
  return (
    <section className="board-box" aria-label="Scoreboard">
      <div className="board">
        <div className="board-id">
          <Heading>{to ? <Link to={to}>{sides}</Link> : sides}</Heading>
          <p className="muted small">{match.format}, {match.venue}</p>
        </div>
        {stage}
        <LiveStatus status={status} viewers={viewers} savedAt={savedAt} />
        <div className="board-score">
          <p className="batting"><Crest team={team} />{score.team}</p>
          <Total score={score} ref={totalRef} />
          <dl className="rates">
            <div><dt>Overs</dt><dd>{score.overs}</dd></div>
            <div><dt>Run rate</dt><dd>{score.runRate.toFixed(2)}</dd></div>
            {score.requiredRate !== null && !result && <div><dt>Required</dt><dd>{score.requiredRate.toFixed(2)}</dd></div>}
          </dl>
          <Equation match={match} />
        </div>
        {children}
        <AtCrease card={card} crease={match.crease} bowlerId={balls.at(-1)?.bowler.id} />
        <OverRail balls={balls} />
        <OverStrip overs={card?.overs ?? []} total={parseInt(match.format.slice(1), 10)} color={team.color} />
      </div>
    </section>
  );
}

/** The score in one line. It takes over at the top of the window as the big score scrolls out of sight. */
export function ScoreBar({ total, match, balls }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => setOn(e.intersectionRatio < 0.5 && e.boundingClientRect.top < 0), { threshold: 0.5 });
    watch.observe(total.current);
    return () => watch.disconnect();
  }, [total]);
  const { score, result } = match;
  const team = match.teams.find((t) => t.id === score.teamId);
  const last = balls.at(-1);
  return (
    <div className="score-bar" data-on={on || undefined}>
      <button type="button" className="wrap" onClick={() => window.scrollTo({ top: 0, behavior: glide() })}>
        <Crest team={team} size="sm" />
        <b>{score.short}</b>
        <b className="bar-score">{score.runs}/{score.wickets}</b>
        <span className="muted num">({score.overs})</span>
        {result ? <span className="bar-note">{result.text}</span> : score.required !== null ? <span className="bar-note num">need {score.required} off {score.ballsLeft}</span> : <span className="bar-note quiet muted num">Run rate {score.runRate.toFixed(2)}</span>}
        {last && <BallMark ball={last} />}
        <span className="sr">Back to the scoreboard</span>
        <Icon name="up" size={16} />
      </button>
    </div>
  );
}
