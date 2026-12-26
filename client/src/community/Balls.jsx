import { memo, useMemo, useState } from 'react';
import { AiTag, Button, Notice, Segmented } from '../components/ui.jsx';
import { plural } from './model.js';
import { Mark } from './parts.jsx';

const big = (b) => b.boundary || (b.wicket && b.how !== 'retired hurt');

const Row = memo(function Row({ b, fresh, onChange }) {
  return (
    <li className={`delivery${b.wicket && b.how !== 'retired hurt' ? ' is-wicket' : b.boundary ? ' is-boundary' : ''}${fresh ? ' fresh' : ''}`}>
      <div>
        <span className="when num">{b.label}</span>
        <Mark ball={b} />
        <div className={onChange && 'with-change'}>
          <div>
            {b.type === 'ball' && <p className="line">{b.bowler.name} to {b.batter.name}{b.freeHit && ', free hit'}</p>}
            <p className="say">{b.commentary.text}{b.commentary.source === 'ai' && <AiTag what="Written by AI from this ball’s data" />}</p>
            {b.revised && <p className="line">Corrected by the scorer</p>}
          </div>
          {onChange && b.type === 'ball' && <Button variant="quiet" size="sm" onClick={() => onChange(b.seq)} aria-label={`Change ball ${b.label}`}>Change</Button>}
        </div>
      </div>
    </li>
  );
});

const PAGE = 48;

/** Every ball, newest first, in overs. `onChange` adds a way to correct each one. */
export function Balls({ balls, onChange, filter = true, latest = balls.at(-1)?.seq }) {
  const [show, setShow] = useState('all');
  const [count, setCount] = useState(PAGE);
  const overs = useMemo(() => {
    const groups = [];
    for (const b of balls.filter((x) => show === 'all' || big(x)).slice(-count).reverse()) {
      const key = `${b.innings}.${b.over}`;
      if (groups.at(-1)?.key !== key) groups.push({ key, over: b.over, end: b.score, team: b.score.team, balls: [] });
      groups.at(-1).balls.push(b);
    }
    return groups;
  }, [balls, show, count]);
  const total = balls.filter((x) => show === 'all' || big(x)).length;
  return (
    <section aria-label="Ball by ball">
      {filter && balls.length > 0 && <Segmented label="Show" options={[['all', 'Every ball'], ['key', 'Boundaries and wickets']]} value={show} onChange={(k) => { setShow(k); setCount(PAGE); }} />}
      {!overs.length && <Notice title="Nothing here yet">{show === 'all' ? 'Each ball shows up here as it is scored.' : 'The next boundary or wicket will show up here.'}</Notice>}
      {overs.map((o) => (
        <div className="over" key={o.key}>
          {show === 'all' && <p className="over-head over-long"><b>Over {o.over}</b><span className="muted">{plural(Math.max(...o.balls.map((b) => b.overRuns)), 'run')}</span><span className="num">{o.team} {o.end.runs}/{o.end.wickets}</span></p>}
          <ol className="feed">{o.balls.map((b) => <Row key={b.seq} b={b} fresh={b.seq === latest} onChange={onChange} />)}</ol>
        </div>
      ))}
      {total > count && <Button wide onClick={() => setCount((n) => n + PAGE)}>Show earlier balls</Button>}
    </section>
  );
}
