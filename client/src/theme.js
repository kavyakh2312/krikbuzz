import { useSyncExternalStore } from 'react';

const KEY = 'krikbuzz.theme';
const THEMES = ['system', 'light', 'dark'];
// The browser's own toolbar can't read our stylesheet. These match --bg in tokens.css.
export const TOOLBAR = { light: '#f7f4f0', dark: '#151214' };

/**
 * The chosen theme, kept outside React: switching changes one attribute on the
 * page and tells the few things that paint for themselves. Nothing remounts, so a
 * match, a half-typed message or a playing ball carries on.
 */
export function createTheme({ storage, media, root, meta }) {
  const read = () => { try { const v = storage().getItem(KEY); return THEMES.includes(v) ? v : 'system'; } catch { return 'system'; } };
  const listeners = new Set();
  let view;

  function apply(choice) {
    const shown = choice === 'system' ? (media.matches ? 'dark' : 'light') : choice;
    if (choice === 'system') delete root.dataset.theme;
    else root.dataset.theme = choice;
    meta('color-scheme').forEach((m) => { m.content = choice === 'system' ? 'light dark' : choice; });
    meta('theme-color').forEach((m) => { m.content = TOOLBAR[shown]; });
    if (view?.choice === choice && view.shown === shown) return;
    view = { choice, shown };
    listeners.forEach((fn) => fn(view));
  }
  apply(read());
  media.addEventListener('change', () => apply(view.choice));

  return {
    get view() { return view; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    choose(choice) {
      if (!THEMES.includes(choice)) return;
      try { storage().setItem(KEY, choice); } catch { /* private mode: lasts for this visit */ }
      apply(choice);
    },
    /** Another tab changed it. */
    sync() { apply(read()); },
  };
}

export const theme = typeof document === 'undefined' ? null : createTheme({
  storage: () => localStorage,
  media: matchMedia('(prefers-color-scheme: dark)'),
  root: document.documentElement,
  meta: (name) => document.querySelectorAll(`meta[name=${name}]`),
});
if (theme) window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) theme.sync(); });

export const useTheme = () => useSyncExternalStore(theme.subscribe, () => theme.view);
