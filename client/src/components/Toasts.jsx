import { useSyncExternalStore } from 'react';
import { Icon } from './icons.jsx';

const LASTS = 6000;
const MOST = 3;
let toasts = [];
let nextId = 1;
const timers = new Map();
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const set = (list) => { toasts = list; listeners.forEach((fn) => fn()); };

function dismiss(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  set(toasts.filter((t) => t.id !== id));
}
const later = (id) => { clearTimeout(timers.get(id)); timers.set(id, setTimeout(dismiss, LASTS, id)); };

/** News about something the fan did, for when they may have moved on from where they did it. */
export function toast(text, { icon = 'check', tone } = {}) {
  const id = nextId;
  nextId += 1;
  toasts.slice(0, Math.max(0, toasts.length + 1 - MOST)).forEach((t) => dismiss(t.id));
  set([...toasts, { id, text, icon, tone }]);
  later(id);
}

export function Toasts() {
  const list = useSyncExternalStore(subscribe, () => toasts);
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone ?? ''}`} onPointerEnter={() => clearTimeout(timers.get(t.id))} onPointerLeave={() => later(t.id)}>
          <Icon name={t.icon} /><p>{t.text}</p>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="close" size={16} /></button>
        </div>
      ))}
    </div>
  );
}
