import { useEffect, useId, useRef } from 'react';
import { Link } from 'react-router';
import { Crest, Icon } from '../components/icons.jsx';
import { toast } from '../components/Toasts.jsx';
import { BallMark, IconButton, Tag } from '../components/ui.jsx';
import { clock, day, plural } from './model.js';

/** A sheet that comes up from the bottom on a phone and sits in the middle on a wider screen. */
export function Sheet({ title, onClose, foot, className = '', children }) {
  const ref = useRef(null);
  const pressed = useRef(false);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close(); // gives the focus back
  }, []);
  return (
    <dialog ref={ref} className={`dialog sheet ${className}`} aria-labelledby={id} onClose={() => { if (!ref.current?.open) onClose(); }}
      onPointerDown={(e) => { pressed.current = e.target === ref.current; }} onClick={(e) => { if (pressed.current && e.target === ref.current) onClose(); }}>
      <div className="dialog-head"><h2 id={id} tabIndex={-1} autoFocus>{title}</h2><IconButton icon="close" label="Close" tip={null} onClick={onClose} /></div>
      <div className="dialog-body">{children}</div>
      {foot && <div className="sheet-foot">{foot}</div>}
    </dialog>
  );
}

/** One of several, as buttons big enough for a thumb. `why` explains one that can't be chosen. */
export function Pick({ label, options, value, onChange, many = false, columns = 3 }) {
  const on = (k) => (many ? value.includes(k) : value === k);
  const id = useId();
  return (
    <div className="pick" role="group" aria-labelledby={id}>
      <p className="pick-label" id={id}>{label}</p>
      <div className="pick-options" data-columns={columns}>
        {options.map(({ id: k, text, note, why }) => (
          <button type="button" key={k} className="pick-one" aria-pressed={on(k)} disabled={Boolean(why)} onClick={() => onChange(many ? (on(k) ? value.filter((x) => x !== k) : [...value, k]) : k)}>
            <span>{text}</span>{(why || note) && <small>{why || note}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Stepper({ label, hint, value, min = 0, max = 99, onChange }) {
  const id = useId();
  const set = (n) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="stepper">
        <button type="button" aria-label="One fewer" disabled={value <= min} onClick={() => set((Number(value) || min) - 1)}>−</button>
        <input id={id} inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value === '' ? '' : /^\d+$/.test(e.target.value) ? Number(e.target.value) : value)} aria-describedby={hint ? `${id}-note` : undefined} />
        <button type="button" aria-label="One more" disabled={value >= max} onClick={() => set((Number(value) || 0) + 1)}>+</button>
      </div>
      {hint && <p className="hint" id={`${id}-note`}>{hint}</p>}
    </div>
  );
}

export const Switch = ({ label, hint, checked, onChange }) => (
  <label className="switch"><span>{label}{hint && <small>{hint}</small>}</span><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>
);

/** What a ball did, in a round mark. The shared one, plus what only a real match has. */
export function Mark({ ball: b, fresh }) {
  if (b.type === 'penalty') return <span className="ball extra" role="img" aria-label={`${plural(b.runs, 'penalty run')}`}>+{b.runs}</span>;
  if (b.kind === 'dead') return <span className="ball extra" role="img" aria-label="Dead ball">db</span>;
  if (b.type === 'out' && b.how === 'retired hurt') return <span className="ball extra" role="img" aria-label="Retired hurt">rh</span>;
  return <BallMark ball={b} fresh={fresh} />;
}

export const Friendly = () => <span className="friendly">Friendly match</span>;

export function Status({ m }) {
  if (m.status === 'draft') return <Tag>Not finished</Tag>;
  if (m.status === 'upcoming') return <Tag>Upcoming</Tag>;
  if (m.status === 'completed') return <Tag>Completed</Tag>;
  if (m.quiet || m.card?.paused) return <Tag tone="near">{m.card?.paused ? 'Paused' : 'Quiet'}</Tag>;
  return <Tag tone="live"><span className="lamp" aria-hidden="true" />Live</Tag>;
}

export function MatchCard({ m, to = `/community/${m.id}`, children }) {
  const innings = m.card?.innings ?? [];
  const news = m.card?.result?.text ?? (m.quiet ? `No ball since ${day(m.quiet)}`
    : m.card?.break ? `Innings break. ${m.teams.find((t) => t.id !== innings[0].team).name} need ${m.card.target}`
      : m.status === 'live' ? (innings.length === 2 ? `Second innings, chasing ${m.card.target}` : 'First innings')
        : m.status === 'upcoming' ? (m.startsAt ? day(m.startsAt) : 'Starts soon') : '');
  return (
    <article className="match-card friendly-card">
      <div className="friendly-top"><Friendly /><span className="tags">{m.private && <Tag><Icon name="lock" size={12} />Private</Tag>}<Status m={m} /></span></div>
      <h3><Link to={to}>{m.name}</Link></h3>
      <ul className="friendly-teams">
        {m.teams.map((t) => {
          const i = innings.find((x) => x.team === t.id);
          return <li key={t.id}><span className="who"><Crest team={t} />{t.name}</span><span className="num">{i ? <><b>{i.runs}/{i.wickets}</b> <span className="muted">({i.overs})</span></> : <span className="muted">{innings.length ? 'Yet to bat' : ''}</span>}</span></li>;
        })}
      </ul>
      <div className="friendly-facts">
        {news && <p className="friendly-news">{news}</p>}
        <p className="muted small">{[m.overs && plural(m.overs, 'over'), m.side && `${m.side} a side`, [m.ground, m.city].filter(Boolean).join(', ')].filter(Boolean).join('. ')}</p>
      </div>
      {children}
    </article>
  );
}

/** The phone's own share sheet, or the clipboard. */
export async function share({ title, text, url }) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied.', { tone: 'good' }); } catch { window.prompt('Copy this link', url); }
}

export { clock };
