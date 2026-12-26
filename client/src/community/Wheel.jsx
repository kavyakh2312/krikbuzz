import { useId, useMemo, useRef, useState } from 'react';
import { fromPoint, isOff, middleOf, SECTORS, sectorOf, shotsOf, toPoint, totals } from '../../../shared/community/wheel.js';
import { Segmented } from '../components/ui.jsx';
import { nameOf, plural } from './model.js';

const R = 212;
const at = (angle, r, hand) => toPoint(angle, r * R, hand).map((n) => Math.round(n * 10) / 10);

function slice(sector, hand) {
  const [a, b] = [at(middleOf(sector) - 22.5, 1, hand), at(middleOf(sector) + 22.5, 1, hand)];
  return `M0 0L${a}A${R} ${R} 0 0 ${hand === 'left' ? 0 : 1} ${b}Z`;
}

/** The ground from above: grass mown in bands, the inner ring and the rope. Only a picture. */
function Ground() {
  const id = useId();
  return (
    <g className="w-ground" aria-hidden="true">
      <clipPath id={id}><circle r={R} /></clipPath>
      <circle r={R} className="w-field" />
      <g className="w-mown" clipPath={`url(#${id})`}>{[-3, -1, 1, 3].map((n) => <rect key={n} x={n * 53 - 26.5} y={-R} width="53" height={R * 2} />)}</g>
      <circle r={R * 0.46} className="w-ring" />
    </g>
  );
}

/** The field: eight equal parts, the batter in the middle, straight past the bowler at the bottom. */
function Field({ hand, chosen, children, onSector, focusable, label }) {
  const refs = useRef([]);
  const [at_, setAt] = useState(0);
  // Arrow keys go round the picture clockwise, whichever way round the sides are.
  const step = hand === 'left' ? -1 : 1;
  function onKey(e, i) {
    const by = { ArrowRight: step, ArrowDown: step, ArrowLeft: -step, ArrowUp: -step }[e.key];
    if (by) { e.preventDefault(); const to = (i + by + 8) % 8; setAt(to); refs.current[to].focus(); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSector(i); }
  }
  return (
    <>
      <Ground />
      {SECTORS.map((name, i) => (
        <path key={name} d={slice(i, hand)} className="w-slice" data-on={chosen === i || undefined}
          {...(focusable && { ref: (el) => { refs.current[i] = el; }, role: 'button', tabIndex: i === at_ ? 0 : -1, 'aria-label': label(i), 'aria-pressed': chosen === undefined ? undefined : chosen === i, onKeyDown: (e) => onKey(e, i) })} />
      ))}
      <g className="w-lines" aria-hidden="true">{[0, 45, 90, 135].map((a) => { const [[x1, y1], [x2, y2]] = [at(a, 1, hand), at(a + 180, 1, hand)]; return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} />; })}<circle r={R - 5} className="w-rope" /></g>
      <g className="w-pitch" aria-hidden="true"><path className="w-turf" d="M-20-22H20V82H-20z" /><path className="w-crease" d="M-20 0H20M-13-22V0M13-22V0M-13-13H13" /></g>
      {children}
    </>
  );
}

const Words = ({ sector, hand, r = 0.69, dy = 7, className, children }) => { const [x, y] = at(middleOf(sector), r, hand); return <text x={x} y={y + dy} className={className} aria-hidden="true">{children}</text>; };

/**
 * "Where did the ball go?" A tap anywhere on the field gives an exact direction.
 * With the keyboard or a screen reader it is one of the eight parts, and stored as that.
 */
export function AskWheel({ hand, value, onPick }) {
  const svg = useRef(null);
  const sector = (i) => onPick({ touch: 'hit', angle: null, sector: i, distance: null });
  function tap(e) {
    if (e.detail === 0) { const i = [...svg.current.querySelectorAll('.w-slice')].indexOf(e.target); if (i >= 0) sector(i); return; } // pressed by a screen reader, so there is no point to read
    const box = svg.current.getBoundingClientRect();
    const unit = (Math.min(box.width, box.height) / 432) * R; // the rope, in pixels
    const [x, y] = [(e.clientX - box.left - box.width / 2) / unit, (e.clientY - box.top - box.height / 2) / unit];
    if (Math.hypot(x, y) > 1.08) return;
    const { angle, distance } = fromPoint(x, y, hand);
    onPick({ touch: 'hit', angle, sector: sectorOf(angle), distance });
  }
  const spot = value?.touch === 'hit' && value.angle != null ? at(value.angle, value.distance ?? 0.6, hand) : null;
  return (
    <svg ref={svg} className="wheel ask" viewBox="-216 -216 432 432" role="group" aria-label={`Field, for a ${hand === 'left' ? 'left' : 'right'}-hander. Arrow keys move, Enter chooses.`} onClick={tap}>
      <Field hand={hand} focusable label={(i) => `${SECTORS[i]}, ${isOff(i) ? 'off' : 'leg'} side`} chosen={value?.touch === 'hit' ? value.sector : undefined} onSector={sector}>
        {SECTORS.map((name, i) => <Words key={name} sector={i} hand={hand} className="w-name">{name}</Words>)}
        {spot && <g className="shot" aria-hidden="true"><line x2={spot[0]} y2={spot[1]} /><circle cx={spot[0]} cy={spot[1]} r="8" className="s-run" /></g>}
      </Field>
    </svg>
  );
}

const kindOf = (b) => (b.wicket ? 'out' : b.off === 'bat' && b.boundary ? (b.boundary === 6 ? 'six' : 'four') : b.batRuns === 0 ? 'dot' : b.batRuns === 1 ? 'one' : b.batRuns === 2 ? 'two' : 'three');
/** Told apart by shape as well as colour. */
function Shape({ kind, x = 0, y = 0 }) {
  const g = {
    dot: <circle r="6" className="s-dot" />, one: <circle r="7" className="s-run" />, two: <rect x="-7" y="-7" width="14" height="14" className="s-run" />, three: <path d="M0-9L9 7H-9z" className="s-run" />,
    four: <><rect x="-13" y="-13" width="26" height="26" rx="6" className="s-four" /><text y="8" className="s-four-t">4</text></>,
    six: <><circle r="15" className="s-six" /><text y="8" className="s-six-t">6</text></>,
    out: <><path d="M0-16L16 0L0 16L-16 0z" className="s-out" /><text y="7" className="s-out-t">W</text></>,
  }[kind];
  return <g transform={`translate(${x} ${y})`}>{g}</g>;
}
const KEY = [['dot', 'Dot'], ['one', '1'], ['two', '2'], ['three', '3 or more'], ['four', 'Four'], ['six', 'Six'], ['out', 'Out']];
const RUNS = [['all', 'All runs'], ['0', 'Dots'], ['1', 'Ones'], ['2', 'Twos'], ['3', 'Threes'], ['4', 'Fours'], ['6', 'Sixes'], ['W', 'Wickets']];

/** Where the runs came: totals in each part as in the picture, or every shot as a line. */
export function WheelPanel({ state, match, start }) {
  const last = state.innings.at(-1);
  const [innings, setInnings] = useState(start?.innings ?? last?.n ?? 1);
  const [batter, setBatter] = useState(start?.batter ?? '');
  const [runs, setRuns] = useState('all');
  const [look, setLook] = useState('runs');
  const [sector, setSector] = useState(null);
  const inn = state.innings.find((i) => i.n === innings);
  const filter = { innings, batter: batter || undefined, runs: runs === 'all' ? undefined : runs === 'W' ? 'W' : Number(runs) };
  const sums = useMemo(() => totals(state.feed, { innings, batter: batter || undefined }), [state, innings, batter]);
  const shots = useMemo(() => shotsOf(state.feed, filter), [state, innings, batter, runs]);
  if (!match.wheel && !shots.length) return <p className="muted">This match doesn’t record where the ball goes.</p>;
  if (!inn) return <p className="muted">The wheel fills in once the match starts.</p>;
  const hand = batter ? state.people[batter].hand : 'right';
  const by = SECTORS.map((_, i) => shots.filter((b) => b.shot.sector === i));
  const add = (list) => list.reduce((n, b) => n + b.batRuns, 0);
  const pick = (i) => setSector(sector === i ? null : i);
  const listed = sector === null ? [] : by[sector];
  return (
    <section className="wagon" aria-label="Wagon wheel">
      <div className="wagon-tools">
        {state.innings.length > 1 && <Segmented label="Innings" options={state.innings.map((i) => [i.n, match.teams.find((t) => t.id === i.batting).name])} value={innings} onChange={(n) => { setInnings(n); setBatter(''); setSector(null); }} className="even" />}
        <select aria-label="Batter" value={batter} onChange={(e) => { setBatter(e.target.value); setSector(null); }}><option value="">All batters</option>{inn.batters.map((b) => <option key={b.id} value={b.id}>{nameOf(state, b.id)}</option>)}</select>
        <select aria-label="Which balls" value={runs} onChange={(e) => setRuns(e.target.value)}>{RUNS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <Segmented label="Show" options={[['runs', 'Runs'], ['shots', 'Shots']]} value={look} onChange={setLook} className="even" />
      </div>
      <div className="wagon-body">
        <div className="wagon-field">
        {look === 'shots' && <p className="wagon-ends muted small"><span>{hand === 'left' ? 'Leg side' : 'Off side'}</span><span>{hand === 'left' ? 'Off side' : 'Leg side'}</span></p>}
        <svg className="wheel" viewBox="-216 -216 432 432" role="group" aria-label={`Wagon wheel for ${batter ? nameOf(state, batter) : match.teams.find((t) => t.id === inn.batting).name}. Choose a part of the field to list its shots.`} onClick={(e) => { const i = [...e.currentTarget.querySelectorAll('.w-slice')].indexOf(e.target); if (i >= 0) pick(i); }}>
          <Field hand={hand} focusable label={(i) => `${SECTORS[i]}, ${isOff(i) ? 'off' : 'leg'} side: ${plural(add(by[i]), 'run')} from ${plural(by[i].length, 'shot')}`} chosen={sector ?? undefined} onSector={pick}>
            {look === 'runs' && SECTORS.map((n, i) => <Words key={n} sector={i} hand={hand} dy={15} className="w-total">{runs === 'W' || runs === '0' ? by[i].length : add(by[i])}</Words>)}
            {look === 'runs' && [2, 5].map((i) => <Words key={i} sector={i} hand={hand} r={0.75} dy={40} className="w-side">{isOff(i) ? 'Off side' : 'Leg side'}</Words>)}
            {look === 'shots' && <g aria-hidden="true">{shots.map((b) => { const [x, y] = at(b.shot.angle ?? middleOf(b.shot.sector), b.shot.distance ?? 0.6, hand); return <g key={b.seq} className={`shot ${kindOf(b)}${b.shot.exact ? '' : ' rough'}`}><line x2={x} y2={y} /><Shape kind={kindOf(b)} x={x} y={y} /></g>; })}</g>}
          </Field>
        </svg>
        </div>
        <div className="wagon-side">
          <div className="wagon-sums">
            <p><b className="big">{sums.all}</b><span>{plural(sums.all, 'run').replace(/^\d+ /, '')} off the bat</span></p>
            <p><b className="disc four">{sums.fours}</b><span>in fours</span></p>
            <p><b className="disc six">{sums.sixes}</b><span>in sixes</span></p>
          </div>
          <p className="muted small">{sums.known} of {sums.all} runs have a direction. Extras aren’t included. {batter ? `Shown for ${nameOf(state, batter)}, who bats ${hand}-handed.` : 'Shown as for a right-hander. A left-hander’s off side is counted as off side.'} The bowler’s end is at the bottom.</p>
          {look === 'shots' && (
            <>
              <ul className="wagon-key" aria-label="What the marks mean">{KEY.map(([k, t]) => <li key={k}><svg viewBox="-17 -17 34 34" aria-hidden="true"><Shape kind={k} /></svg>{t}</li>)}</ul>
              {shots.some((b) => !b.shot.exact) && <p className="muted small">A dashed line means only the part of the field was recorded.</p>}
            </>
          )}
          {sector !== null && (
            <div className="wagon-list" role="status">
              <h3>{SECTORS[sector]}</h3>
              {listed.length ? <ul>{listed.slice(-12).reverse().map((b) => <li key={b.seq}><span className="num muted">{b.label}</span> {nameOf(state, b.striker)}: {b.wicket ? 'out' : plural(b.batRuns, 'run')}</li>)}</ul> : <p className="muted">No shots here.</p>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
