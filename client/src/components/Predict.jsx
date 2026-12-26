import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { ballsUntil, plural } from '../utils/match.js';
import { Icon } from './icons.jsx';
import { toast } from './Toasts.jsx';
import { Button, Notice, Problem, Skeleton, Tag } from './ui.jsx';

const BUCKETS = ['0-5', '6-10', '11+'];
const range = (bucket) => bucket.replace('-', '–');
const earned = (p) => `Over ${p.over} went for ${p.runs}. You earned ${p.points ? plural(p.points, 'point') : 'no points'}.`;

export function usePredictions(match, settled) {
  const { user } = useAuth();
  const [mine, setMine] = useState(null);
  const open = useRef(new Set()); // predictions we have seen waiting for their over
  const id = match?.id;
  const load = useCallback(async () => {
    if (!user || !id) { setMine([]); open.current.clear(); return; }
    try {
      const { predictions } = await api(`/matches/${id}/predictions/me`);
      setMine(predictions);
      predictions.forEach((p) => {
        if (p.status === 'pending') open.current.add(p.id);
        else if (open.current.delete(p.id) && p.status === 'scored') toast(earned(p), { tone: p.points === 10 ? 'good' : undefined, icon: p.points ? 'check' : 'next' });
      });
    } catch { setMine((m) => m ?? []); }
  }, [id, user]);
  useEffect(() => {
    // Everyone's over ends at once, so spread the requests out a little.
    const t = setTimeout(load, settled ? Math.random() * 800 : 0);
    return () => clearTimeout(t);
  }, [load, settled]);
  return {
    mine: mine ?? [], loading: mine === null, reload: load,
    add: (p) => { open.current.add(p.id); setMine((m) => [p, ...(m ?? []).filter((x) => x.id !== p.id)]); },
  };
}

function closes(match) {
  const left = ballsUntil(match);
  if (left === null) return 'Closes when the chase starts';
  return left > 0 ? `Closes in ${plural(left, 'ball')}` : 'Closes with the next ball';
}

/**
 * Uses the live match, not the stage, so an over locks when it really starts. `shown` is
 * the ball on screen. `full` also says how the over being bowled is going; elsewhere the
 * scoreboard beside the card does.
 */
export function PredictCard({ match, predictions, live, shown, full = false }) {
  const { user, askToLogin } = useAuth();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const next = match.nextPrediction;
  const key = next && `${match.loop}.${next.innings}.${next.over}`;
  useEffect(() => setError(''), [key]);
  if (!next) return <section className="predict"><h2>Predictions open when the next match starts</h2><p className="muted small">That&rsquo;s a few seconds from now.</p></section>;
  const same = (p) => p.loop === match.loop && p.innings === next.innings && p.over === next.over;
  const placed = predictions.mine.find(same);
  const inPlay = predictions.mine.find((p) => p.status === 'pending' && !same(p) && p.loop === match.loop);
  const latest = !full && predictions.mine.find((p) => p.status === 'scored' && p.loop === match.loop);
  const over = full && shown && shown.loop === match.loop && shown.innings === match.innings ? shown : null;
  const soFar = inPlay && shown && shown.innings === inPlay.innings && shown.over === inPlay.over ? shown.overRuns : 0;

  async function choose(bucket) {
    if (!user) { askToLogin('Create an account to predict overs and earn points.'); return; }
    setBusy(bucket);
    setError('');
    try {
      const r = await api(`/matches/${match.id}/predictions`, { method: 'POST', body: { ...next, bucket } });
      predictions.add(r.prediction);
    } catch (e) {
      setError(e.message);
      if (e.code === 'already_predicted') predictions.reload();
    } finally { setBusy(null); }
  }
  return (
    <section className="predict" aria-labelledby="predict-title">
      <div className="row-head">
        <h2 id="predict-title">Runs in over {next.over}{next.innings !== match.innings ? ' of the chase' : ''}?</h2>
        <Tag tone={placed ? 'good' : undefined}>{placed && <Icon name="lock" size={14} />}{placed ? 'Locked in' : closes(match)}</Tag>
      </div>
      <div className="buckets" role="group" aria-label="Runs">
        {BUCKETS.map((b) => {
          const picked = placed?.bucket === b;
          return (
            <button type="button" key={b} disabled={Boolean(placed) || busy !== null || !live} aria-pressed={picked} onClick={() => choose(b)}>
              <b>{range(b)}</b>
              <span>{picked && <Icon name="check" size={16} />}{busy === b && <span className="spinner" aria-hidden="true" />}{picked ? 'Your pick' : busy === b ? 'Saving' : 'runs'}</span>
            </button>
          );
        })}
      </div>
      {error ? <Problem>{error}</Problem> : (
        <p className="muted small">{!live ? 'You can predict again when the connection is back.' : placed ? `Scored when over ${next.over} ends.` : '10 points for the right range, 3 for the one beside it.'}</p>
      )}
      {(inPlay || latest || over) && (
        <p className="in-play">
          {inPlay ? <><span><b>Over {inPlay.over} is in play.</b> You said {range(inPlay.bucket)}.</span><span className="num"><b>{soFar}</b> so far</span></>
            : latest ? <><span>{earned(latest)}</span><Points value={latest.points} /></>
              : <><b>Over {over.over} {over.overComplete ? 'is done' : 'is in play'}</b><span className="num"><b>{over.overRuns}</b> {over.overComplete ? (over.overRuns === 1 ? 'run' : 'runs') : 'so far'}</span></>}
        </p>
      )}
    </section>
  );
}

const Points = ({ value }) => <Tag tone={value === 10 ? 'good' : value === 3 ? 'near' : undefined}>{value ? `+${value}` : '0'}</Tag>;

const Rank = ({ r, me }) => (
  <tr className={me ? 'me' : undefined}>
    <td><span className={`rank${r.rank <= 3 && r.points > 0 ? ` podium r${r.rank}` : ''}`}>{r.rank}</span></td>
    <th scope="row">{r.name}{me && <Tag tone="good">You</Tag>}</th><td>{r.exact}</td><td><b className="points">{r.points}</b></td>
  </tr>
);

export const Leaderboard = memo(function Leaderboard({ matchId, live, settled, onPredict }) {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(`/matches/${matchId}/leaderboard`).then((d) => { setData(d); setError(null); }).catch(setError), [matchId]);
  useEffect(() => {
    const t = setTimeout(load, settled ? Math.random() * 800 : 0);
    return () => clearTimeout(t);
  }, [load, user, settled]);
  const rows = data?.leaderboard;
  const mine = (r) => r.userId === user?.id;
  return (
    <section aria-labelledby="board-title">
      <div className="row-head">
        <h2 id="board-title">Leaderboard</h2>
        {data?.me && <p className="muted small num">You&rsquo;re {data.me.rank} of {data.total.toLocaleString()}</p>}
      </div>
      {!data && !error && <Skeleton lines={5} label="Loading the leaderboard" />}
      {error && !data && <Notice title="The leaderboard didn’t load" action={<Button onClick={load}>Try again</Button>}>{error.message}</Notice>}
      {rows?.length === 0 && <Notice title="Nobody has predicted yet" action={<Button variant="primary" onClick={onPredict}>Predict an over</Button>}>The first right answer goes straight to the top.</Notice>}
      {rows?.length > 0 && (
        <table className="ranks">
          <thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Points</th></tr></thead>
          <tbody>
            {rows.map((r) => <Rank key={r.userId} r={r} me={mine(r)} />)}
            {data.me && !rows.some(mine) && <Rank r={data.me} me />}
          </tbody>
        </table>
      )}
      {!live && data && <p className="muted small">Reconnecting. Points may be behind.</p>}
    </section>
  );
});

const outcome = (p) => (p.status === 'pending' ? 'Not over yet' : p.status === 'void' ? 'Not bowled' : plural(p.runs, 'run'));
const SHORT = 6;

export function PredictionHistory({ mine, loading, loop }) {
  const [all, setAll] = useState(false);
  if (loading) return <Skeleton lines={3} label="Loading your predictions" />;
  if (!mine.length) return null;
  const rows = all ? mine : mine.slice(0, SHORT);
  const groups = [];
  for (const p of rows) {
    const name = `${p.loop === loop ? '' : 'Earlier match, '}${p.innings === 1 ? 'first innings' : 'the chase'}`;
    if (groups.at(-1)?.name !== name) groups.push({ name, rows: [] });
    groups.at(-1).rows.push(p);
  }
  return (
    <section aria-labelledby="mine-title">
      <h2 id="mine-title">Your predictions</h2>
      <table className="history">
        <thead><tr><th scope="col">Over</th><th scope="col">You said</th><th scope="col">Result</th><th scope="col">Points</th></tr></thead>
        {groups.map((g, i) => (
          <tbody key={i}>
            <tr className="group"><th colSpan={4} scope="rowgroup">{g.name[0].toUpperCase() + g.name.slice(1)}</th></tr>
            {g.rows.map((p) => <tr key={p.id}><th scope="row">{p.over}</th><td>{range(p.bucket)}</td><td className={p.status === 'scored' ? undefined : 'muted'}>{outcome(p)}</td><td>{p.status === 'scored' && <Points value={p.points} />}</td></tr>)}
          </tbody>
        ))}
      </table>
      {mine.length > SHORT && !all && <Button wide onClick={() => setAll(true)}>Show all {mine.length}</Button>}
    </section>
  );
}
