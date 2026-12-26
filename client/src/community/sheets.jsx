import { useMemo, useState } from 'react';
import { build, effective, RuleError, waysOut } from '../../../shared/community/engine.js';
import { howOut } from '../../../shared/community/words.js';
import { Button, Problem } from '../components/ui.jsx';
import { nameOf, plural } from './model.js';
import { setupOf } from './outbox.js';
import { Pick, Sheet, Stepper, Switch } from './parts.jsx';
import { AskWheel } from './Wheel.jsx';

const WAYS = { bowled: 'Bowled', caught: 'Caught', lbw: 'LBW', 'run out': 'Run out', stumped: 'Stumped', 'hit wicket': 'Hit wicket', obstructing: 'Obstructing', 'hit twice': 'Hit it twice' };
const ORDER = Object.keys(WAYS);

/** What would happen, worked out by the same engine that will score it. */
export function foresee(match, log, event) {
  try {
    return { state: build(setupOf(match), [...log, { ...event, seq: (log.at(-1)?.seq ?? 0) + 1, at: Date.now() }]) };
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    return { error };
  }
}

const KEEP = { dead: ['type', 'kind', 'striker', 'other', 'bowler'], wide: ['type', 'kind', 'striker', 'other', 'bowler', 'ran', 'short', 'boundary', 'overthrow', 'crossed', 'deliberate', 'faces', 'wicket', 'next', 'agreed'] };
/** Only the fields this kind of ball has, so nothing left over from another choice is stored. */
export function tidy(ball) {
  const e = { type: 'ball', ...ball };
  for (const k of Object.keys(e)) if (e[k] === undefined || e[k] === false || e[k] === 0 || (k === 'wicket' && !e[k]) || (KEEP[e.kind] && !KEEP[e.kind].includes(k))) delete e[k];
  if (!e.boundary) delete e.overthrow;
  if (!e.deliberate) delete e.faces;
  if (e.off !== 'body') delete e.noStroke;
  if (!e.wicket) { delete e.next; delete e.agreed; } else {
    const { type, out, by = [], end, prevented, faces } = e.wicket;
    e.wicket = { type, out, by, ...(type === 'run out' && { end }), ...(type === 'obstructing' && prevented && { prevented: true, faces }) };
    if (type === 'caught') e.off = 'bat';
    if (type === 'lbw' && e.off === 'bat') delete e.off;
  }
  return e;
}

const fielders = (state, inn) => Object.values(state.people).filter((p) => p.team === inn.bowling && !p.gone);
const batting = (state, inn) => [inn.facing, inn.other].filter(Boolean).map((id) => ({ id, text: nameOf(state, id), note: id === inn.facing ? 'facing' : 'other end' }));

/** Who can come in next: the usual one first, and why someone may need a word with the other captain. */
export function nextIn(state, without = []) {
  const list = (state.waiting ?? []).filter((w) => !without.includes(w.id));
  return list.map((w) => ({ id: w.id, text: nameOf(state, w.id), note: w.hurt ? 'was hurt' : w.ask ? 'other captain must agree' : undefined, ask: w.ask, usual: !w.hurt && !w.ask }));
}

/** The questions a dismissal needs, and no others. */
function WicketFields({ ball, change, state, inn, free, people }) {
  const w = ball.wicket;
  const set = (patch) => change({ wicket: { ...w, ...patch } });
  const allowed = waysOut(ball.kind, free);
  const catchers = fielders(state, inn).map((p) => ({ id: p.id, text: p.name, note: p.id === ball.bowler ? 'bowler' : p.keeper ? 'keeper' : undefined }));
  const withSub = [...catchers, { id: 'sub', text: 'Substitute' }];
  const keeper = catchers.find((c) => c.note === 'keeper')?.id;
  const ends = ['run out', 'obstructing'].includes(w?.type);
  const others = people ?? batting(state, inn);
  const next = nextIn(state);
  const pickType = (type) => change({ wicket: { type, out: ball.striker, by: type === 'stumped' && keeper ? [keeper] : [], end: undefined }, ...(!['run out', 'obstructing'].includes(type) && { ran: 0, crossed: false, boundary: 0, overthrow: false }), ...(type === 'caught' && { off: 'bat' }) });
  return (
    <>
      <Pick label="How" options={ORDER.filter((t) => allowed.includes(t)).map((t) => ({ id: t, text: WAYS[t] }))} value={w?.type} onChange={pickType} />
      {w?.type === 'caught' && <Pick label="Caught by" options={withSub} value={w.by[0]} onChange={(id) => set({ by: w.by[0] === id ? [] : [id] })} />}
      {w?.type === 'stumped' && <Pick label="Stumped by" options={withSub} value={w.by[0]} onChange={(id) => set({ by: [id] })} />}
      {ends && others.length > 1 && <Pick label="Who is out" columns={2} options={others} value={w.out} onChange={(out) => set({ out })} />}
      {w?.type === 'run out' && <Pick label="At which end" columns={2} options={[{ id: 'striker', text: 'Keeper’s end' }, { id: 'bowler', text: 'Bowler’s end' }]} value={w.end} onChange={(end) => set({ end })} />}
      {ends && (
        <>
          <Pick label="Runs completed before it" columns={4} options={[0, 1, 2, 3].map((n) => ({ id: n, text: String(n) }))} value={ball.ran ?? 0} onChange={(ran) => change({ ran, ...(ran && ball.kind !== 'wide' && !ball.off && { off: 'bat' }) })} />
          {ball.ran > 0 && ball.kind !== 'wide' && <Pick label="Those runs came off" options={OFF} value={ball.off ?? 'bat'} onChange={(off) => change({ off })} />}
        </>
      )}
      {w?.type === 'run out' && <Pick label="Thrown by (you can choose two)" options={withSub} many value={w.by} onChange={(by) => set({ by: by.slice(-2) })} />}
      {w?.type === 'obstructing' && (
        <>
          <Switch label="They had crossed on the next run" checked={Boolean(ball.crossed)} onChange={(crossed) => change({ crossed })} />
          <Switch label="It stopped a catch" checked={Boolean(w.prevented)} onChange={(prevented) => set({ prevented, faces: prevented ? 'new' : undefined })} />
          {w.prevented && <Pick label="Fielding captain chooses who faces" columns={2} options={[{ id: 'new', text: 'The new batter' }, { id: 'other', text: 'The one still in' }]} value={w.faces} onChange={(faces) => set({ faces })} />}
        </>
      )}
      {w && next.length > 0 && inn.wickets + 1 < inn.limit && <Pick label="Next in" options={[...next, { id: 'none', text: 'Nobody', note: 'ends the innings' }]} value={ball.next} onChange={(id) => change({ next: id, agreed: next.find((n) => n.id === id)?.ask || undefined })} />}
    </>
  );
}

const OFF = [{ id: 'bat', text: 'The bat' }, { id: 'none', text: 'Byes', note: 'hit nothing' }, { id: 'body', text: 'Leg byes', note: 'hit the batter' }];

export function WicketSheet({ match, log, state, start, onScore, onClose }) {
  const inn = state.innings.at(-1);
  const [ball, setBall] = useState(() => ({ kind: 'valid', ran: 0, striker: inn.facing, other: inn.other, bowler: inn.bowler, ...start, next: nextIn(state).find((n) => n.usual)?.id }));
  const event = tidy(ball);
  const ready = ball.wicket && (ball.wicket.type !== 'run out' || ball.wicket.end);
  const seen = useMemo(() => (ready ? foresee(match, log, event) : null), [ball]);
  const after = seen?.state;
  const now = after?.innings.at(-1);
  const row = now?.batters.find((b) => b.id === ball.wicket.out);
  const who = nameOf(state, ball.wicket?.out ?? inn.facing);
  return (
    <Sheet title={ball.wicket ? `${who} is out` : 'Wicket'} onClose={onClose}
      foot={(
        <>
          {seen?.error ? <Problem>{seen.error.message}</Problem> : row && (
            <p className="confirm" role="status"><b>{who} {howOut(row.out, state.people)}, {row.runs} ({row.balls})</b>
              {now.ended ? (after.result ? 'That ends the match.' : 'That ends the innings.') : after.needs === 'batter' ? 'You’ll choose the next batter after this.' : !ball.next || ball.next === 'none' ? `${nameOf(state, now.facing)} faces the next ball.` : now.facing === ball.next ? `${nameOf(state, ball.next)} comes in and faces the next ball.` : `${nameOf(state, ball.next)} comes in. ${nameOf(state, now.facing)} faces the next ball.`}
            </p>
          )}
          <Button variant="danger" size="lg" wide disabled={!row} onClick={() => onScore(event)}>{ready || !ball.wicket ? 'Record the wicket' : 'Choose the end'}</Button>
        </>
      )}>
      {start?.kind && <p className="muted small">On a {start.kind === 'wide' ? 'wide' : 'no-ball'}. Only what that ball allows is shown.</p>}
      {inn.freeHit && <p className="muted small">This is a free hit, so most dismissals don’t count.</p>}
      <WicketFields ball={ball} change={(patch) => setBall({ ...ball, ...patch })} state={state} inn={inn} free={inn.freeHit} />
    </Sheet>
  );
}

export function ExtrasSheet({ onScore, onWicket, onPenalty, onClose, teams }) {
  const [wicket, setWicket] = useState(false);
  const [nb, setNb] = useState(null);
  const send = (e) => (wicket ? onWicket(e) : onScore(tidy(e)));
  const plus = (n) => (n === 4 ? { boundary: 4 } : n === 6 ? { boundary: 6 } : { ran: n });
  const row = (title, note, first, list, act) => (
    <section className="extra-row" aria-label={title}>
      <p><b>{title}</b><span className="muted small">{note}</span></p>
      <div>{first && <button type="button" className="key first" onClick={() => act(0)}>{first}</button>}{list.map((n) => <button type="button" key={n} className="key" aria-label={`${title}, ${n === 4 || n === 6 ? 'boundary' : plural(n, 'run')}`} onClick={() => act(n)}>{first ? `+${n}` : n}</button>)}</div>
    </section>
  );
  if (nb !== null) {
    return (
      <Sheet title={`No-ball, and ${nb === 4 ? 'a boundary' : plural(nb, 'run')}`} onClose={onClose}>
        <Pick label="The runs came off" options={OFF} onChange={(off) => send({ kind: 'noball', off, ...plus(nb) })} />
      </Sheet>
    );
  }
  return (
    <Sheet title="Extras" onClose={onClose}>
      <div className="extras">
        {row('Wide', '1 run, bowled again', 'Wide', [1, 2, 3, 4], (n) => send({ kind: 'wide', ...plus(n) }))}
        {row('No-ball', '1 run, bowled again', 'No-ball', [1, 2, 3, 4, 6], (n) => (n === 0 ? send({ kind: 'noball' }) : n === 6 ? send({ kind: 'noball', off: 'bat', boundary: 6 }) : setNb(n)))}
        {row('Byes', 'missed bat and batter', null, [1, 2, 3, 4], (n) => send({ kind: 'valid', off: 'none', ...plus(n) }))}
        {row('Leg byes', 'came off the batter', null, [1, 2, 3, 4], (n) => send({ kind: 'valid', off: 'body', ...plus(n) }))}
        <Switch label="A wicket fell too" hint="Asks how after you choose the extra" checked={wicket} onChange={setWicket} />
        <section className="extra-row" aria-label="Penalty runs">
          <p><b>5 penalty runs</b><span className="muted small">given by the umpire</span></p>
          <div>{teams.map((t) => <button type="button" key={t.id} className="key text" onClick={() => onPenalty(t.id)}>To {t.name}</button>)}</div>
        </section>
      </div>
      <p className="muted small">A 4 here is a boundary. For overthrows, short runs or four all run, use “Another kind of ball” under More.</p>
    </Sheet>
  );
}

export function FiveSheet({ onScore, onOther, onClose }) {
  return (
    <Sheet title="Five runs" onClose={onClose}>
      <div className="menu-list">
        <button type="button" onClick={() => onScore(tidy({ kind: 'valid', off: 'bat', ran: 5 }))}><b>All run</b><small>They ran five</small></button>
        <button type="button" onClick={() => onScore(tidy({ kind: 'valid', off: 'bat', ran: 1, boundary: 4, overthrow: true }))}><b>One run and four overthrows</b><small>The throw reached the boundary</small></button>
        <button type="button" onClick={onOther}><b>Something else</b><small>Set each part yourself</small></button>
      </div>
    </Sheet>
  );
}

const KINDS = [{ id: 'valid', text: 'Counts' }, { id: 'wide', text: 'Wide' }, { id: 'noball', text: 'No-ball' }, { id: 'dead', text: 'Dead ball' }];

/** Every part of a ball. For the unusual ones, and for changing any ball already scored. */
export function BallSheet({ title, match, log, state, change, onScore, onClose, onRemove }) {
  const old = change && effective(log).find((e) => e.seq === change);
  const entry = change && state.feed.find((b) => b.seq === change);
  const inn = change ? state.innings[entry.innings - 1] : state.innings.at(-1);
  const [ball, setBall] = useState(() => {
    if (!old) return { kind: 'valid', off: 'bat', ran: 0, striker: inn.facing, other: inn.other, bowler: inn.bowler };
    const { seq, at, revised, type, ...rest } = old;
    return { ran: 0, ...rest, striker: entry.striker, other: entry.other, bowler: entry.bowler };
  });
  const [shot, setShot] = useState(entry?.shot ?? null);
  const [swap, setSwap] = useState(null);
  const set = (patch) => setBall({ ...ball, ...patch });
  const event = tidy({ ...ball, ...(ball.ran && ball.kind !== 'wide' && !ball.off && { off: 'bat' }) });
  const wrap = (e, s) => (change ? { type: 'revise', changes: [{ target: change, event: e }], ...(s && { swap: s }) } : e);
  const seen = useMemo(() => foresee(match, log, wrap(event, swap)), [ball, swap]);
  // A later ball can become impossible. Look for two batters whose places, swapped from there on, make it right again.
  const fixes = useMemo(() => {
    if (!change || !seen.error?.seq || seen.error.seq <= change) return [];
    const from = seen.error.seq;
    const mates = Object.values(state.people).filter((p) => p.team === inn.batting);
    const out = [];
    for (let i = 0; i < mates.length; i += 1) for (let j = i + 1; j < mates.length && out.length < 3; j += 1) {
      const s = { from, a: mates[i].id, b: mates[j].id };
      if (foresee(match, log, wrap(event, s)).state) out.push(s);
    }
    return out;
  }, [seen]);
  const now = seen.state?.innings[inn.n - 1];
  const was = change ? state.innings[inn.n - 1].score : null;
  const seenBall = seen.state?.feed.find((b) => b.seq === (change ?? (log.at(-1)?.seq ?? 0) + 1));
  const runner = ball.kind !== 'dead';
  const canAsk = change && match.wheel && seenBall && ball.kind !== 'wide' && runner && !seenBall.extras.byes && !seenBall.extras.legByes && (!ball.wicket || ['caught', 'run out'].includes(ball.wicket.type));
  const late = seen.error?.seq > (change ?? Infinity) && state.feed.find((b) => b.seq === seen.error.seq);
  const moved = JSON.stringify(shot) !== JSON.stringify(entry?.shot ?? null);
  const pair = [ball.striker, ball.other].filter(Boolean).map((id) => ({ id, text: nameOf(state, id) }));
  const options = (team) => Object.values(state.people).filter((p) => p.team === team).map((p) => <option key={p.id} value={p.id}>{p.name}</option>);
  return (
    <Sheet title={title ?? `Change ball ${entry.label}`} onClose={onClose} className="tall"
      foot={(
        <>
          {seen.error ? (
            <div className="grid-2">
              <Problem>{late ? `Ball ${late.label ?? ''} can’t stay as it is: ${seen.error.message}` : seen.error.message}</Problem>
              {fixes.map((s) => <Button key={`${s.a}${s.b}`} onClick={() => setSwap(s)}>Swap {nameOf(state, s.a)} and {nameOf(state, s.b)} from there on</Button>)}
            </div>
          ) : (
            <p className="confirm" role="status"><b>{change ? `${now.score.runs}/${now.score.wickets} (${now.score.overs})` : `Adds ${plural(seenBall?.runs ?? 0, 'run')}`}</b>
              {change ? `It was ${was.runs}/${was.wickets} (${was.overs}).${seen.state.result && JSON.stringify(seen.state.result) !== JSON.stringify(state.result) ? ' The result changes.' : ''}` : `${nameOf(state, now.facing) || 'The next batter'} faces the next ball.`}
              {swap && ` ${nameOf(state, swap.a)} and ${nameOf(state, swap.b)} are swapped from there on.`}
            </p>
          )}
          <div className="sheet-actions">
            {onRemove && <Button onClick={() => onRemove(change)}>Take it out</Button>}
            <Button variant="primary" size="lg" disabled={Boolean(seen.error)} onClick={() => onScore(wrap(event, swap), moved && canAsk ? { type: 'shot', ball: change, touch: shot.touch, angle: shot.angle ?? null, sector: shot.sector ?? null, distance: shot.distance ?? null } : null)}>{change ? 'Save the change' : 'Record the ball'}</Button>
          </div>
        </>
      )}>
      <Pick label="Kind of ball" columns={4} options={KINDS} value={ball.kind} onChange={(kind) => set({ kind, wicket: ball.wicket && kind !== 'dead' && waysOut(kind, entry?.freeHit ?? inn.freeHit).includes(ball.wicket.type) ? ball.wicket : null, ...(kind === 'wide' && { off: undefined, boundary: ball.boundary === 6 ? 0 : ball.boundary }) })} />
      {runner && (
        <>
          {!(ball.boundary === 6) && <Stepper label="Runs they ran" max={20} value={ball.ran ?? 0} onChange={(ran) => set({ ran: ran || 0 })} />}
          {ball.kind !== 'wide' && <Pick label="Came off" options={OFF} value={ball.off ?? (ball.ran || ball.boundary ? undefined : null)} onChange={(off) => set({ off, ...(off !== 'bat' && ball.boundary === 6 && { boundary: 0 }) })} />}
          <Pick label="Boundary" columns={2} options={[{ id: 'no', text: 'No' }, { id: '4', text: 'Four' }, ...(ball.kind !== 'wide' && (ball.off ?? 'bat') === 'bat' ? [{ id: '6', text: 'Six' }] : []), { id: 'throw', text: 'Overthrow' }]} value={ball.boundary ? (ball.overthrow ? 'throw' : String(ball.boundary)) : 'no'} onChange={(k) => set({ boundary: k === 'no' ? 0 : k === '6' ? 6 : 4, overthrow: k === 'throw', ...(k === '6' && { off: 'bat', ran: 0 }) })} />
          {ball.boundary === 4 && <Switch label="They had crossed on another run" hint={ball.overthrow ? 'When the ball was thrown' : 'When it reached the boundary'} checked={Boolean(ball.crossed)} onChange={(crossed) => set({ crossed })} />}
          {ball.off === 'body' && <Switch label="No shot was offered" hint="Then leg byes don’t count" checked={Boolean(ball.noStroke)} onChange={(noStroke) => set({ noStroke })} />}
          {ball.ran > 0 && <Stepper label="Short runs" hint="Called by the umpire. They don’t count." max={ball.ran} value={ball.short ?? 0} onChange={(short) => set({ short: short || 0 })} />}
          {ball.short > 0 && pair.length > 1 && <Switch label="Run short on purpose" hint="No runs, and 5 to the fielding side" checked={Boolean(ball.deliberate)} onChange={(deliberate) => set({ deliberate, faces: undefined })} />}
          {ball.deliberate && <Pick label="Fielding captain chooses who faces" columns={2} options={pair} value={ball.faces} onChange={(faces) => set({ faces })} />}
          <Switch label="A wicket fell" checked={Boolean(ball.wicket)} onChange={(on) => set({ wicket: on ? { type: 'run out', out: ball.striker, by: [], end: 'striker' } : null, next: undefined })} />
          {ball.wicket && <WicketFields ball={ball} change={set} state={state} inn={inn} free={entry?.freeHit ?? inn.freeHit} people={pair} />}
        </>
      )}
      {change && (
        <div className="grid-2">
          <div className="field"><label htmlFor="ball-striker">Facing</label><select id="ball-striker" value={ball.striker} onChange={(e) => set({ striker: e.target.value, ...(e.target.value === ball.other && { other: ball.striker }), ...(ball.wicket?.out === ball.striker && { wicket: { ...ball.wicket, out: e.target.value } }) })}>{options(inn.batting)}</select></div>
          <div className="field"><label htmlFor="ball-bowler">Bowler</label><select id="ball-bowler" value={ball.bowler} onChange={(e) => set({ bowler: e.target.value })}>{options(inn.bowling)}</select></div>
        </div>
      )}
      {canAsk && (
        <div className="change-shot">
          <p className="pick-label">Where it went</p>
          <AskWheel hand={state.people[ball.striker]?.hand} value={shot} onPick={setShot} />
          {!seenBall.batRuns && <Pick label="Or" columns={2} options={[{ id: 'missed', text: 'Missed' }, { id: 'left', text: 'Left alone' }]} value={shot?.touch} onChange={(touch) => setShot({ touch, angle: null, sector: null, distance: null })} />}
        </div>
      )}
    </Sheet>
  );
}

/** A batter who leaves without a ball: retired, run out backing up, or timed out. */
export function LeaveSheet({ how: kind, match, log, state, onScore, onClose }) {
  const inn = state.innings.at(-1);
  const [how, setHow] = useState(kind === 'retire' ? 'retired hurt' : 'run out');
  const [player, setPlayer] = useState(kind === 'retire' ? inn.facing : inn.other);
  const [next, setNext] = useState(() => nextIn(state).find((n) => n.usual)?.id);
  const list = nextIn(state);
  const event = { type: 'out', how, player, by: how === 'run out' ? [inn.bowler] : [], ...(next && { next }), ...(list.find((n) => n.id === next)?.ask && { agreed: true }) };
  const seen = useMemo(() => foresee(match, log, event), [how, player, next]);
  const now = seen.state?.innings.at(-1);
  return (
    <Sheet title={kind === 'retire' ? 'Retire a batter' : 'Run out before the ball'} onClose={onClose}
      foot={(
        <>
          {seen.error ? <Problem>{seen.error.message}</Problem> : <p className="confirm" role="status"><b>{nameOf(state, player)}, {how}</b>{now.ended ? 'That ends the innings.' : seen.state.needs === 'batter' ? 'You’ll choose the next batter after this.' : `${nameOf(state, now.facing)} faces the next ball.`}</p>}
          <Button variant="danger" size="lg" wide disabled={Boolean(seen.error)} onClick={() => onScore(event)}>Record it</Button>
        </>
      )}>
      {kind === 'retire' ? (
        <>
          <Pick label="Who" columns={2} options={batting(state, inn)} value={player} onChange={setPlayer} />
          <Pick label="Why" columns={2} options={[{ id: 'retired hurt', text: 'Hurt or ill', note: 'may bat again, no wicket' }, { id: 'retired out', text: 'Chose to leave', note: 'counts as a wicket' }]} value={how} onChange={setHow} />
        </>
      ) : <p>{nameOf(state, inn.other)} left the crease too early, and {nameOf(state, inn.bowler)} broke the wicket at the bowler’s end. No ball is counted.</p>}
      {list.length > 0 && <Pick label="Next in" options={[...list, { id: 'none', text: 'Nobody' }]} value={next} onChange={setNext} />}
    </Sheet>
  );
}

export function ReplaceSheet({ match, log, state, onScore, onClose }) {
  const [out, setOut] = useState(null);
  const [name, setName] = useState('');
  const [hand, setHand] = useState('right');
  const [id] = useState(() => `p${Math.random().toString(36).slice(2, 9)}`);
  const event = { type: 'replace', out, in: { id, name: name.trim(), hand } };
  const seen = useMemo(() => (out ? foresee(match, log, event) : {}), [out, name, hand]);
  return (
    <Sheet title="Replace a player" onClose={onClose} foot={(<>{seen.error && <Problem>{seen.error.message}</Problem>}<Button variant="primary" size="lg" wide disabled={!out || !name.trim() || Boolean(seen.error)} onClick={() => onScore(event)}>Replace</Button></>)}>
      <p className="muted small">Both captains must agree. The new player can’t bat if the one leaving has batted.</p>
      {match.teams.map((t) => <Pick key={t.id} label={`Leaving ${t.name}`} options={Object.values(state.people).filter((p) => p.team === t.id && !p.gone).map((p) => ({ id: p.id, text: p.name }))} value={out} onChange={setOut} />)}
      <div className="field"><label htmlFor="new-player">Coming in</label><input id="new-player" value={name} maxLength={24} autoComplete="off" onChange={(e) => setName(e.target.value)} /></div>
      <Pick label="Bats" columns={2} options={[{ id: 'right', text: 'Right-handed' }, { id: 'left', text: 'Left-handed' }]} value={hand} onChange={setHand} />
    </Sheet>
  );
}
