import { Component, useEffect } from 'react';
import { Link } from 'react-router';
import { mark } from '../utils/match.js';
import { Icon, Stumps } from './icons.jsx';

const cx = (...names) => names.filter(Boolean).join(' ');

/** One main action on a screen is `primary`. `danger` is for what can't be undone. */
export function Button({ variant = 'secondary', size, icon, busy = false, wide = false, to, className, children, ...rest }) {
  const props = { className: cx('btn', variant, size, wide && 'wide', className), ...rest };
  const inside = <>{busy ? <span className="spinner" aria-hidden="true" /> : icon && <Icon name={icon} />}{children}</>;
  if (to) return <Link to={to} {...props}>{inside}</Link>;
  return <button type="button" aria-busy={busy || undefined} {...props}>{inside}</button>;
}

/** An icon needs words too: read out as the label, and shown as a tooltip. */
export function IconButton({ icon, label, tip = label, className, ...rest }) {
  return <button type="button" className={cx('icon-btn', className)} aria-label={label} data-tip={tip} {...rest}><Icon name={icon} /></button>;
}

export const Tag = ({ tone, title, children }) => <span className={cx('tag', tone)} title={title}>{children}</span>;

/** Small print that says who wrote a line. Only text the AI really wrote gets it. */
export const AiTag = ({ what = 'Written by AI from the match data' }) => <Tag tone="ai" title={what}>AI</Tag>;

export function Segmented({ label, options, value, onChange, className }) {
  return (
    <div className={cx('segmented', className)} role="group" aria-label={label}>
      {options.map(([k, text]) => <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{text}</button>)}
    </div>
  );
}

export function BallMark({ ball, fresh }) {
  const m = mark(ball);
  return <span className={cx('ball', m.kind, fresh && 'fresh')} role="img" aria-label={m.label}>{m.kind !== 'dot' && m.text}</span>;
}

/** A number that settles digit by digit: only the digits that changed move. */
export function Roll({ value }) {
  const digits = [...String(value)];
  return <span>{digits.map((d, i) => <span className="digit" key={`${digits.length - i}:${d}`}>{d}</span>)}</span>;
}

export function Notice({ title, children, action, level: Title = 'p' }) {
  return <div className="notice"><Stumps /><Title className="notice-title">{title}</Title>{children && <p>{children}</p>}{action}</div>;
}

/** Something went wrong here, next to what caused it. */
export const Problem = ({ children, action }) => <p className="problem" role="alert"><Icon name="alert" size={18} /><span>{children}</span>{action}</p>;

export const Skeleton = ({ lines = 4, label = 'Loading' }) => (
  <div className="skeleton" role="status" aria-label={label}>{Array.from({ length: lines }, (_, i) => <span key={i} />)}</div>
);

/** Match cards on their way. */
export const CardsLoading = ({ label }) => <div className="skeleton cards" role="status" aria-label={label}><span /><span /><span /></div>;

/** The top of a page: its name, a line on what it is for, and what to do there. */
export const PageHead = ({ title, note, level: Title = 'h1', id, children }) => (
  <div className="page-head"><div><Title id={id}>{title}</Title>{note && <p>{note}</p>}</div>{children && <div className="page-acts">{children}</div>}</div>
);

/**
 * The innings so far, an over at a time: taller for more runs, a red cap for a wicket.
 * The same figures are written in the scorecard and Insights, so this is only a picture.
 */
export function OverStrip({ overs, total, color }) {
  if (!total || total > 60) return null;
  const most = Math.max(10, ...overs.map((o) => o.runs));
  return (
    <div className="strip team" style={{ '--team': color }} aria-hidden="true">
      <p>Runs in each over</p>
      <ol>{Array.from({ length: total }, (_, i) => { const o = overs[i]; return <li key={i} data-w={o?.wickets > 0 || undefined}>{o && <i style={{ height: `${Math.max(8, (o.runs / most) * 100)}%` }} />}</li>; })}</ol>
    </div>
  );
}

/** The scoreboard's own shape while it loads, so nothing moves when the score arrives. */
export const BoardSkeleton = () => (
  <div className="board-box" role="status" aria-label="Loading the match">
    <div className="board loading"><div className="board-id"><span /><span /></div><div className="scene"><div className="stage" /><div className="stage-bar" /></div><div className="board-score"><span /><span /><span /></div><div className="crease"><span /><span /></div><div className="rail" /><div className="strip" /></div>
  </div>
);

export function Page({ className, title, children }) {
  useTitle(title);
  return <main id="main" tabIndex={-1} className={cx('wrap', className)}>{children}</main>;
}

/** How the page should move when someone presses something. */
export const glide = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');

function useTitle(title) {
  useEffect(() => { if (title) document.title = title; }, [title]);
}

/** One broken section shows a message; the score above it keeps running. */
export class Boundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error }; }

  retry = () => {
    // A section fetched on demand can vanish after an update. A fresh page has the new one.
    if (/import|module|chunk/i.test(this.state.error.message)) window.location.reload();
    else this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;
    return <Notice title="This section stopped working" action={<Button variant="primary" onClick={this.retry}>Try again</Button>}>The live score isn&rsquo;t affected.</Notice>;
  }
}
