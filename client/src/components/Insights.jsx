import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { plural } from '../utils/match.js';
import { Crest } from './icons.jsx';
import { Button, Notice, Skeleton } from './ui.jsx';

const H = 190;
const LEFT = 26;
const FOOT = 24;

/** Runs per over. One chart per innings on a shared scale, so the two compare directly. Drawn at its real size, so the numbers stay readable on a phone. */
function OverChart({ card, team, max, total }) {
  const { color } = team;
  const box = useRef(null);
  const [W, setW] = useState(0);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const size = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    size.observe(box.current);
    return () => size.disconnect();
  }, []);
  const slot = (W - LEFT - 4) / total;
  const bar = Math.min(24, slot * 0.76);
  const x = (i) => LEFT + 4 + i * slot;
  const y = (r) => H - FOOT - (r / max) * (H - FOOT - 24);
  const o = hover !== null && card.overs[hover];
  return (
    <figure className="chart team" style={{ '--team': color }}>
      <figcaption><Crest team={team} size="sm" /><b>{card.team}</b><span className="muted small num">{o ? `Over ${o.over}: ${plural(o.runs, 'run')}${o.wickets ? `, ${plural(o.wickets, 'wicket')}` : ''}. ${o.bowler} bowled.` : `${card.runs}/${card.wickets}`}</span></figcaption>
      <div ref={box} style={{ height: H }}>
        {W > 0 && (
          <svg width={W} height={H} role="img" aria-label={`Runs in each over for ${card.team}. The table below has every value.`} onMouseLeave={() => setHover(null)}>
            {[0, Math.round(max / 2), max].map((t) => <g key={t}><line x1={LEFT} x2={W} y1={y(t)} y2={y(t)} className="grid" /><text x={LEFT - 6} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
            {card.overs.map((v, i) => {
              const top = y(v.runs);
              const h = H - FOOT - top;
              const r = Math.min(4, h, bar / 2);
              return (
                <g key={v.over} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                  <rect x={x(i) - (slot - bar) / 2} y="0" width={slot} height={H} fill="transparent" />
                  {h > 0 && <path d={`M${x(i)} ${H - FOOT}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} className="run-bar" opacity={hover === null || hover === i ? 1 : 0.45} />}
                  {Array.from({ length: v.wickets }, (_, k) => <circle key={k} cx={x(i) + bar / 2} cy={top - 8 - k * 11} r="4" className="fall" />)}
                </g>
              );
            })}
            {[1, 5, 10, 15, 20].filter((n) => n <= total).map((n) => <text key={n} x={x(n - 1) + bar / 2} y={H - 6} textAnchor="middle">{n}</text>)}
          </svg>
        )}
      </div>
    </figure>
  );
}

function stats(balls) {
  const legal = balls.filter((b) => b.kind === 'legal');
  const runs = balls.reduce((n, b) => n + b.runs, 0);
  const inBoundaries = balls.reduce((n, b) => n + (b.boundary ?? 0), 0);
  return {
    dots: legal.length ? Math.round((legal.filter((b) => b.runs === 0).length * 100) / legal.length) : 0,
    boundaries: balls.filter((b) => b.boundary).length,
    share: runs ? Math.round((inBoundaries * 100) / runs) : 0,
    kinds: [['Dots', (b) => b.batRuns === 0 && b.kind !== 'wide'], ['Ones', (b) => b.batRuns === 1], ['Twos', (b) => b.batRuns === 2], ['Threes', (b) => b.batRuns === 3], ['Fours', (b) => b.batRuns === 4], ['Sixes', (b) => b.batRuns === 6]]
      .map(([k, f]) => [k, balls.filter(f).length]),
  };
}

export const Insights = memo(function Insights({ matchId, loop, innings, format, teams, scorecard, balls }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    setHistory(null);
    setError(null);
    api(`/matches/${matchId}/feed?scope=loop`).then((r) => on && setHistory(r.balls)).catch((e) => on && setError(e));
    return () => { on = false; };
  }, [matchId, loop, tries]);

  const byInnings = useMemo(() => {
    if (!history) return {};
    const seen = new Map([...history, ...balls].filter((b) => b.loop === loop).map((b) => [b.seq, b]));
    return Object.fromEntries([1, 2].map((n) => [n, stats([...seen.values()].filter((b) => b.innings === n))]));
  }, [history, balls, loop]);

  if (error) return <Notice title="Insights didn’t load" action={<Button onClick={() => setTries(tries + 1)}>Try again</Button>}>{error.message}</Notice>;
  if (!history) return <Skeleton lines={6} label="Loading insights" />;
  const played = scorecard.filter((c) => c.overs.length);
  const max = Math.max(12, ...scorecard.flatMap((c) => c.overs.map((o) => o.runs)));
  const side = (c) => teams.find((t) => t.id === c.teamId);
  const best = (c) => [...c.partnerships, c.partnership].reduce((a, p) => (p.runs > a.runs ? p : a), { runs: 0, batters: [] });
  const rows = [
    ['Run rate', (c) => c.runRate.toFixed(2)],
    ['Fours and sixes', (c) => byInnings[c.number].boundaries],
    ['Runs in boundaries', (c) => `${byInnings[c.number].share}%`],
    ['Dot balls', (c) => `${byInnings[c.number].dots}%`],
    ['Best partnership', (c) => best(c).runs],
  ];
  const now = scorecard.find((c) => c.number === innings);
  const kinds = byInnings[innings].kinds;
  const most = Math.max(1, ...kinds.map(([, n]) => n));
  return (
    <div className="insights">
      <section aria-labelledby="overs-title">
        <div className="row-head"><h2 id="overs-title">Runs in each over</h2>{played.length > 0 && <p className="legend muted small"><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" className="fall" /></svg>a wicket</p>}</div>
        {played.length ? (
          <>
            <div className="charts">{played.map((c) => <OverChart key={c.number} card={c} team={side(c)} max={max} total={parseInt(format.slice(1), 10)} />)}</div>
            <details>
              <summary>Show as a table</summary>
              <table>
                <thead><tr><th scope="col">Over</th>{scorecard.map((c) => <th scope="col" key={c.number}>{c.team}</th>)}</tr></thead>
                <tbody>{Array.from({ length: Math.max(...scorecard.map((c) => c.overs.length)) }, (_, i) => (
                  <tr key={i}><th scope="row">{i + 1}</th>{scorecard.map((c) => <td key={c.number}>{c.overs[i] ? `${c.overs[i].runs}${c.overs[i].wickets ? ` (${plural(c.overs[i].wickets, 'wicket')})` : ''}` : ''}</td>)}</tr>
                ))}</tbody>
              </table>
            </details>
          </>
        ) : <Notice title="No completed overs yet">The chart starts after the first over.</Notice>}
      </section>
      <div className="pair">
        <section aria-labelledby="how-title">
          <h2 id="how-title">How {now.team} are scoring</h2>
          <dl className="bars team" style={{ '--team': side(now).color }}>{kinds.map(([k, n]) => (
            <div key={k}><dt>{k}</dt><dd><span className="track" aria-hidden="true">{n > 0 && <span style={{ width: `${(n / most) * 100}%` }} />}</span><b className="num">{n}</b></dd></div>
          ))}</dl>
        </section>
        <section aria-labelledby="compare-title">
          <h2 id="compare-title">{scorecard.length > 1 ? 'Side by side' : 'So far'}</h2>
          <table>
            <thead><tr><th scope="col"><span className="sr">Measure</span></th>{scorecard.map((c) => <th scope="col" key={c.number}><abbr title={c.team}>{c.short}</abbr></th>)}</tr></thead>
            <tbody>{rows.map(([label, f]) => <tr key={label}><th scope="row">{label}</th>{scorecard.map((c) => <td key={c.number}>{f(c)}</td>)}</tr>)}</tbody>
          </table>
        </section>
      </div>
    </div>
  );
});
