import { Fragment, memo, useState } from 'react';
import { currentStand, overs, plural } from '../utils/match.js';
import { Crest } from './icons.jsx';

const rate = (r, b) => (b ? ((r * 100) / b).toFixed(0) : '0');
const SR = <abbr title="Strike rate: runs per 100 balls">SR</abbr>;
const ECON = <abbr title="Economy: runs per over">Econ</abbr>;

function Batting({ card }) {
  const e = card.extras;
  return (
    <table className="stats">
      <caption>Batting</caption>
      <thead><tr><th scope="col"><span className="sr">Batter</span></th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">{SR}</th></tr></thead>
      <tbody>{card.batters.map((b) => (
        <tr key={b.id} className={b.out ? undefined : 'in'}>
          <th scope="row">{b.name}<small>{b.out ? b.dismissal : 'not out'}</small></th>
          <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{rate(b.runs, b.balls)}</td>
        </tr>
      ))}</tbody>
      <tfoot>
        <tr><th scope="row">Extras<small>{extras(e).map(([n, name], i, all) => <Fragment key={name}><span className="together">{plural(n, name)}{i < all.length - 1 && ','}</span> </Fragment>)}</small></th><td><b>{e.wides + e.noBalls + e.byes + e.legByes}</b></td><td colSpan={4} /></tr>
        <tr className="sum"><th scope="row">Total<small>{overs(card.legalBalls)} overs</small></th><td><b>{card.runs}/{card.wickets}</b></td><td colSpan={4}><span className="muted small">{card.runRate.toFixed(2)} an over</span></td></tr>
      </tfoot>
    </table>
  );
}

/** Only the kinds there have been: "5 wides, 1 leg bye". */
const extras = (e) => [[e.wides, 'wide'], [e.noBalls, 'no-ball'], [e.byes, 'bye'], [e.legByes, 'leg bye']].filter(([n]) => n);

const Bowling = ({ card }) => (
  <table className="stats">
    <caption>Bowling</caption>
    <thead><tr><th scope="col"><span className="sr">Bowler</span></th><th scope="col">O</th><th scope="col"><abbr title="Maidens">M</abbr></th><th scope="col">R</th><th scope="col">W</th><th scope="col">{ECON}</th></tr></thead>
    <tbody>{card.bowlers.map((b) => (
      <tr key={b.id}><th scope="row">{b.name}</th><td>{overs(b.balls)}</td><td>{b.maidens}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{b.economy.toFixed(1)}</td></tr>
    ))}</tbody>
  </table>
);

const Falls = ({ card }) => (
  <table className="stats falls">
    <caption>Fall of wickets</caption>
    <thead><tr><th scope="col">Score</th><th scope="col">Batter</th><th scope="col">Over</th></tr></thead>
    <tbody>{card.fallOfWickets.map((w) => <tr key={w.wicket}><th scope="row">{w.runs}/{w.wicket}</th><td>{w.player}</td><td>{w.overs}</td></tr>)}</tbody>
  </table>
);

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

/** Each stand as a bar, all on one scale, so the innings can be read at a glance. */
function Stands({ card, color }) {
  const now = currentStand(card);
  const rows = [...card.partnerships.map((p) => ({ ...p, open: p.unbroken })), ...(now ? [{ ...now, open: true }] : [])].filter((p) => p.batters.length === 2);
  if (!rows.length) return null;
  const most = Math.max(1, ...rows.map((p) => p.runs));
  return (
    <section className="stands team" style={{ '--team': color }} aria-label="Partnerships">
      <h3>Partnerships</h3>
      <ol>{rows.map((p, i) => (
        <li key={i}>
          <p><span><span className="muted">{ORDINAL[i]}</span> {p.batters.join(' and ')}</span><span className="num"><b>{p.runs}{p.open && <abbr title="Not broken">*</abbr>}</b> <span className="muted">({p.balls})</span></span></p>
          <span className="track" aria-hidden="true"><span style={{ width: `${(p.runs / most) * 100}%` }} /></span>
        </li>
      ))}</ol>
    </section>
  );
}

export const Scorecard = memo(function Scorecard({ scorecard, teams, innings }) {
  const [picked, setPicked] = useState(null);
  const card = scorecard.find((c) => c.number === (picked ?? innings)) ?? scorecard.at(-1);
  const side = (c) => teams.find((t) => t.id === c.teamId);
  return (
    <section className="scorecard" aria-label="Scorecard">
      <h2 className="sr">Scorecard</h2>
      <div className="innings" role="group" aria-label="Innings">
        {[1, 2].map((n) => {
          const c = scorecard.find((x) => x.number === n);
          if (!c) return <p key={n} className="muted small">{teams.find((t) => t.id !== scorecard[0].teamId).name} bat next</p>;
          return (
            <button type="button" key={n} aria-pressed={n === card.number} onClick={() => setPicked(n)}>
              <Crest team={side(c)} /><span>{c.team}</span><span className="num"><b>{c.runs}/{c.wickets}</b> <span className="muted">({overs(c.legalBalls)})</span></span>
            </button>
          );
        })}
      </div>
      <Batting card={card} />
      {card.yetToBat.length > 0 && !card.ended && <p className="aside"><b>Yet to bat</b> {card.yetToBat.join(', ')}</p>}
      <Bowling card={card} />
      <div className="pair">
        {card.fallOfWickets.length > 0 && <Falls card={card} />}
        <Stands card={card} color={side(card).color} />
      </div>
    </section>
  );
});
