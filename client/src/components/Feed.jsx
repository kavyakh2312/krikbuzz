import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { plural, surname } from '../utils/match.js';
import { Icon } from './icons.jsx';
import { AiTag, BallMark, Button, Notice, Segmented } from './ui.jsx';

/** What the finished innings came to. */
export const Summary = memo(function Summary({ summary, title, loop = summary?.loop }) {
  if (!summary) return null;
  return (
    <section className="summary" aria-label="Innings summary">
      <h2>{title ?? (summary.loop !== loop ? 'Last result' : `${summary.team}, ${summary.innings === 1 ? 'first innings' : 'the chase'}`)}</h2>
      <p>{summary.headline}{summary.source === 'ai' && <AiTag />}</p>
      <ul>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </section>
  );
});

/** One delivery. Most are quiet; a boundary is bolder, and only a wicket gets a background. */
const BallRow = memo(function BallRow({ ball: b, fresh }) {
  const w = b.wicket;
  return (
    <li className={`delivery${w ? ' is-wicket' : b.boundary ? ' is-boundary' : ''}${fresh ? ' fresh' : ''}`}>
      <div>
        <span className="when num">{b.label}</span>
        <BallMark ball={b} />
        <div>
          <p className="line">{surname(b.bowler.name)} to {surname(b.batter.name)}</p>
          {b.commentary
            ? <p className="say">{b.commentary.text}{b.commentary.source === 'ai' && <AiTag what="Written by AI from this ball's data" />}</p>
            : <p className="say pending">{w ? `${w.player} is out.` : 'Commentary on its way'}</p>}
          {w && !b.commentary?.text.includes(w.text) && <p className="line out num">{w.player} {w.text} <b>{w.runs}</b> ({w.balls})</p>}
        </div>
      </div>
    </li>
  );
});

/** The last few balls, for the overview. */
export function LatestBalls({ balls, onMore }) {
  const rows = balls.slice(-5).reverse();
  return (
    <section aria-label="Latest balls">
      <div className="row-head"><h2>Latest balls</h2><Button variant="quiet" onClick={onMore}>All commentary<Icon name="next" size={18} /></Button></div>
      <ol className="feed">{rows.map((b, i) => <BallRow key={b.seq} ball={b} fresh={i === 0} />)}</ol>
    </section>
  );
}

const FILTERS = [['all', 'Every ball'], ['key', 'Boundaries and wickets']];
const PAGE = 48;

/**
 * Every ball, newest first, in overs. New balls slide in while the top of the list
 * is in view. Further down they wait behind a button, so what someone is reading
 * never moves under them.
 */
export function Feed({ balls }) {
  const [filter, setFilter] = useState('all');
  const [count, setCount] = useState(PAGE);
  const [held, setHeld] = useState(null); // the newest ball in the list while someone reads further down
  const top = useRef(null);
  const latest = balls.at(-1)?.seq ?? 0;
  const now = useRef(latest);
  now.current = latest;
  useEffect(() => {
    // Everything below counts as on screen, so a jump straight past the start (End, the scrollbar, a restored page) is noticed too.
    const watch = new IntersectionObserver(([e]) => setHeld(e.isIntersecting ? null : now.current), { rootMargin: '-100px 0px 1000000px' });
    watch.observe(top.current);
    return () => watch.disconnect();
  }, []);

  const overs = useMemo(() => {
    const rows = balls.filter((b) => (held === null || b.seq <= held) && (filter === 'all' || b.boundary || b.wicket)).slice(-count).reverse();
    const groups = [];
    for (const b of rows) {
      const key = `${b.loop}.${b.innings}.${b.over}`;
      if (groups.at(-1)?.key !== key) groups.push({ key, over: b.over, end: b.overComplete || b.inningsComplete ? b : null, balls: [] });
      groups.at(-1).balls.push(b);
    }
    return groups;
  }, [balls, filter, held, count]);
  const total = filter === 'all' ? balls.length : balls.filter((b) => b.boundary || b.wicket).length;
  const waiting = held === null ? 0 : balls.filter((b) => b.seq > held && (filter === 'all' || b.boundary || b.wicket)).length;

  return (
    <section aria-label="Ball by ball">
      <div className="row-head">
        <h2 className="sr">Ball by ball</h2>
        <Segmented label="Show" options={FILTERS} value={filter} onChange={(k) => { setFilter(k); setCount(PAGE); }} />
      </div>
      <div ref={top} />
      {waiting > 0 && (
        <div className="new-balls"><Button variant="primary" size="sm" icon="up" onClick={() => { setHeld(null); top.current.scrollIntoView({ block: 'center' }); }}>{plural(waiting, 'new ball')}</Button></div>
      )}
      {!overs.length && <Notice title="Nothing here yet">{filter === 'all' ? 'The first ball is on its way.' : 'The next boundary or wicket will show up here.'}</Notice>}
      {overs.map((o) => (
        <div className="over" key={o.key}>
          {filter === 'all' && (
            <p className="over-head">
              <b>Over {o.over}</b>
              {o.end
                ? <><span className="muted">{plural(o.end.overRuns, 'run')}{o.end.overWickets > 0 && `, ${plural(o.end.overWickets, 'wicket')}`}</span><span className="num">{o.end.score.short} {o.end.score.runs}/{o.end.score.wickets}</span></>
                : <span className="muted">{surname(o.balls[0].bowler.name)} bowling</span>}
            </p>
          )}
          {o.end?.result && filter === 'all' && <p className="over-result"><b>{o.end.result.text}</b></p>}
          <ol className="feed">{o.balls.map((b) => <BallRow key={b.seq} ball={b} fresh={b.seq === latest} />)}</ol>
        </div>
      ))}
      {total > count && <Button wide onClick={() => setCount((n) => n + PAGE)}>Show earlier balls</Button>}
    </section>
  );
}
