import { useState } from 'react';
import { howOut } from '../../../shared/community/words.js';
import { Crest } from '../components/icons.jsx';
import { nameOf, plural, rate, teamOf } from './model.js';

const EXTRAS = [['wides', 'wide'], ['noBalls', 'no-ball'], ['byes', 'bye'], ['legByes', 'leg bye'], ['penalties', 'penalty run']];
export const extrasOf = (inn) => Object.values(inn.extras).reduce((a, b) => a + b, 0);
const ENDED = { 'all out': 'all out', overs: 'overs finished', declared: 'closed', target: 'target reached' };

function Batting({ inn, state }) {
  return (
    <table className="stats">
      <caption>Batting</caption>
      <thead><tr><th scope="col"><span className="sr">Batter</span></th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col"><abbr title="Strike rate: runs per 100 balls">SR</abbr></th></tr></thead>
      <tbody>{inn.batters.map((b) => (
        <tr key={b.id} className={b.status === 'batting' ? 'in' : undefined}>
          <th scope="row">{nameOf(state, b.id)}<small>{b.out ? howOut(b.out, state.people) : 'not out'}</small></th>
          <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.balls ? ((b.runs * 100) / b.balls).toFixed(0) : '–'}</td>
        </tr>
      ))}</tbody>
      <tfoot>
        <tr><th scope="row">Extras<small>{EXTRAS.filter(([k]) => inn.extras[k]).map(([k, w]) => plural(inn.extras[k], w)).join(', ') || 'none'}</small></th><td><b>{extrasOf(inn)}</b></td><td colSpan={4} /></tr>
        <tr className="sum"><th scope="row">Total<small>{inn.score.overs} overs{inn.ended ? `, ${ENDED[inn.ended]}` : ''}</small></th><td><b>{inn.runs}/{inn.wickets}</b></td><td colSpan={4}><span className="muted small">{rate(inn)} an over</span></td></tr>
      </tfoot>
    </table>
  );
}

const Bowling = ({ inn, state }) => (
  <table className="stats">
    <caption>Bowling</caption>
    <thead><tr><th scope="col"><span className="sr">Bowler</span></th><th scope="col">O</th><th scope="col"><abbr title="Maidens">M</abbr></th><th scope="col">R</th><th scope="col">W</th><th scope="col"><abbr title="Economy: runs per over">Econ</abbr></th></tr></thead>
    <tbody>{inn.bowlers.map((b) => <tr key={b.id}><th scope="row">{nameOf(state, b.id)}</th><td>{b.overs}</td><td>{b.maidens}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{b.rate ? (b.runs / b.rate).toFixed(1) : '–'}</td></tr>)}</tbody>
  </table>
);

const Falls = ({ inn, state }) => (
  <table className="stats falls">
    <caption>Fall of wickets</caption>
    <thead><tr><th scope="col">Score</th><th scope="col">Batter</th><th scope="col">Over</th></tr></thead>
    <tbody>{inn.fow.map((w) => <tr key={w.wicket}><th scope="row">{w.runs}/{w.wicket}</th><td>{nameOf(state, w.player)}</td><td>{w.overs}</td></tr>)}</tbody>
  </table>
);

function Stands({ inn, state, color }) {
  const rows = [...inn.stands, inn.stand].filter((s) => s && s.batters.length);
  if (!rows.length) return null;
  const most = Math.max(1, ...rows.map((s) => s.runs));
  return (
    <section className="stands team" style={{ '--team': color }} aria-label="Partnerships">
      <h3>Partnerships</h3>
      <ol>{rows.map((s, i) => (
        <li key={i}>
          <p><span><span className="muted">{i + 1}.</span> {s.batters.map((id) => `${nameOf(state, id)} ${s.of[id] ?? 0}`).join(', ')}</span><span className="num"><b>{s.runs}{!s.broken && <abbr title="Not broken">*</abbr>}</b> <span className="muted">({s.balls})</span></span></p>
          <span className="track" aria-hidden="true"><span style={{ width: `${(s.runs / most) * 100}%` }} /></span>
        </li>
      ))}</ol>
    </section>
  );
}

/** Each over's runs as a bar, with its wickets marked. */
function Overs({ inn, state, color }) {
  const most = Math.max(6, ...inn.overs.map((o) => o.runs));
  return (
    <section className="team over-bars" style={{ '--team': color }} aria-label="Over by over">
      <h3>Over by over</h3>
      <ol>{inn.overs.filter((o) => o.balls).map((o) => (
        <li key={o.n} title={`Over ${o.n}: ${plural(o.runs, 'run')}`}>
          <span className="num muted">{o.n}</span>
          <span className="track" aria-hidden="true"><span style={{ width: `${(o.runs / most) * 100}%` }} /></span>
          <span className="num"><b>{o.runs}</b>{o.wickets > 0 && <span className="fell"> {o.wickets}W</span>}</span>
          <span className="muted small who">{o.bowlers.map((id) => nameOf(state, id)).join(', ')}</span>
        </li>
      ))}</ol>
    </section>
  );
}

/** What the runs were made of. */
function Made({ inn, state }) {
  const balls = state.feed.filter((b) => b.type === 'ball' && b.innings === inn.n && b.kind !== 'dead');
  const count = (f) => balls.filter(f).length;
  const rows = [
    ['Dots', count((b) => !b.runs && !b.wicket)], ['Ones', count((b) => b.batRuns === 1)], ['Twos', count((b) => b.batRuns === 2)], ['Threes', count((b) => b.batRuns === 3)],
    ['Fours', count((b) => b.off === 'bat' && b.boundary === 4)], ['Sixes', count((b) => b.off === 'bat' && b.boundary === 6)],
  ];
  const most = Math.max(1, ...rows.map(([, n]) => n));
  const rope = inn.batters.reduce((n, b) => n + b.fours * 4 + b.sixes * 6, 0);
  const bat = inn.batters.reduce((n, b) => n + b.runs, 0);
  return (
    <section className="team" aria-label="How the runs came">
      <h3>How the runs came</h3>
      <dl className="bars">{rows.map(([k, n]) => <div key={k}><dt>{k}</dt><dd><b className="num">{n}</b><span className="track" aria-hidden="true"><span style={{ width: `${(n / most) * 100}%` }} /></span></dd></div>)}</dl>
      <p className="muted small">{plural(rope, 'run')} in boundaries, {bat - rope} run between the wickets, {extrasOf(inn)} extras.</p>
    </section>
  );
}

export function Cards({ state, match, more = true }) {
  const [picked, setPicked] = useState(null);
  if (!state.innings.length) return <p className="muted">The scorecard fills in once the match starts.</p>;
  const inn = state.innings.find((i) => i.n === picked) ?? state.innings.at(-1);
  const color = teamOf(match, inn.batting).color;
  const rest = inn.yetToBat.map((id) => nameOf(state, id)).join(', ');
  return (
    <section className="scorecard" aria-label="Scorecard">
      <div className="innings" role="group" aria-label="Innings">
        {[1, 2].map((n) => {
          const i = state.innings[n - 1];
          if (!i) return <p key={n} className="muted small">{teamOf(match, state.innings[0].bowling).name} bat next</p>;
          const t = teamOf(match, i.batting);
          return <button type="button" key={n} aria-pressed={i === inn} onClick={() => setPicked(n)}><Crest team={t} /><span>{t.name}</span><span className="num"><b>{i.runs}/{i.wickets}</b> <span className="muted">({i.score.overs})</span></span></button>;
        })}
      </div>
      <Batting inn={inn} state={state} />
      {rest && <p className="aside"><b>{inn.ended ? 'Did not bat' : 'Yet to bat'}</b> {rest}</p>}
      <Bowling inn={inn} state={state} />
      {more && (
        <>
          <div className="pair">{inn.fow.length > 0 && <Falls inn={inn} state={state} />}<Stands inn={inn} state={state} color={color} /></div>
          <div className="pair"><Overs inn={inn} state={state} color={color} /><div className="team" style={{ '--team': color }}><Made inn={inn} state={state} /></div></div>
        </>
      )}
    </section>
  );
}
