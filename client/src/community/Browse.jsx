import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { SETTINGS } from '../../../shared/community/settings.js';
import { Icon } from '../components/icons.jsx';
import { Button, CardsLoading, Notice, Page, PageHead, Problem, Segmented } from '../components/ui.jsx';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { MatchCard } from './parts.jsx';

/** Asks again now and then while someone is looking, so new matches and scores turn up by themselves. */
export function usePolled(load) {
  useEffect(() => {
    let on = true;
    const go = () => { if (document.visibilityState === 'visible') load(() => on); };
    load(() => on);
    const timer = setInterval(go, SETTINGS.homeRefreshMs);
    document.addEventListener('visibilitychange', go);
    return () => { on = false; clearInterval(timer); document.removeEventListener('visibilitychange', go); };
  }, [load]);
}

export function Create({ children = 'Create a match', ...rest }) {
  const { user, askToLogin } = useAuth();
  return user ? <Button to="/community/new" variant="primary" {...rest}>{children}</Button>
    : <Button variant="primary" {...rest} onClick={() => askToLogin('Create an account to set up a match and score it.')}>{children}</Button>;
}

const GROUPS = [['live', 'Live now'], ['upcoming', 'Upcoming'], ['completed', 'Completed']];
const LOOK = [['', 'All'], ['live', 'Live'], ['upcoming', 'Upcoming'], ['completed', 'Completed']];
const TEXT = ['q', 'city', 'ground'];

export function BrowsePage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = GROUPS.some(([k]) => k === params.get('status')) ? params.get('status') : '';
  const query = params.toString();
  const [typed, setTyped] = useState(() => Object.fromEntries(TEXT.map((k) => [k, params.get(k) ?? ''])));
  const [found, setFound] = useState(null); // { live: { matches, next }, ... }
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const wait = useRef(null);
  const place = Boolean(typed.city || typed.ground);

  const load = useCallback(async (still) => {
    try {
      const r = await api(`/community/matches?${query}`);
      if (!still()) return;
      const fresh = status ? { [status]: { matches: r.matches, next: r.next } } : { live: r.live, upcoming: r.upcoming, completed: r.completed };
      // Keep the pages already opened: only the first one is asked for again.
      setFound((was) => (r.enabled === false ? { off: true } : Object.fromEntries(Object.entries(fresh).map(([k, g]) => {
        const old = was?.query === query ? was[k] : null;
        const more = old && old.matches.length > g.matches.length && g.next ? old.matches.filter((m) => !g.matches.some((x) => x.id === m.id)) : [];
        return [k, more.length ? { matches: [...g.matches, ...more], next: old.next } : g];
      }).concat([['query', query]]))));
      setError(null);
    } catch (e) { if (still()) setError(e.message); }
  }, [query, status]);
  usePolled(load);

  const change = (patch, now = false) => {
    const next = { ...typed, ...patch };
    setTyped(next);
    clearTimeout(wait.current);
    wait.current = setTimeout(() => setParams(new URLSearchParams(Object.entries({ status, ...next }).filter(([, v]) => v.trim())), { replace: true }), now ? 0 : 350);
  };
  const look = (k) => { clearTimeout(wait.current); setParams(new URLSearchParams(Object.entries({ ...typed, status: k }).filter(([, v]) => v.trim())), { replace: true }); };
  async function more(k) {
    setBusy(k);
    try {
      const p = new URLSearchParams(params);
      p.set('status', k);
      p.set('after', found[k].next);
      const r = await api(`/community/matches?${p}`);
      setFound((f) => ({ ...f, [k]: { matches: [...f[k].matches, ...r.matches.filter((m) => !f[k].matches.some((x) => x.id === m.id))], next: r.next } }));
    } catch (e) { setError(e.message); } finally { setBusy(null); }
  }
  const groups = found && !found.off ? GROUPS.filter(([k]) => found[k]?.matches.length) : [];
  const searching = TEXT.some((k) => typed[k].trim());
  return (
    <Page className="community" title="Community matches | Krikbuzz Live">
      <PageHead title="Community matches" note="Real friendly matches, scored by the people playing them.">{user && <Button to="/community/mine">Your matches</Button>}<Create /></PageHead>
      <search className="find">
        <div className="find-name"><Icon name="search" /><input type="search" aria-label="Search by match or team name" placeholder="Match or team name" value={typed.q} maxLength={60} onChange={(e) => change({ q: e.target.value })} /></div>
        <details open={place || undefined}><summary>City or ground</summary><div className="find-place">
          <input aria-label="City" placeholder="City" value={typed.city} maxLength={40} onChange={(e) => change({ city: e.target.value })} />
          <input aria-label="Ground" placeholder="Ground" value={typed.ground} maxLength={40} onChange={(e) => change({ ground: e.target.value })} />
        </div></details>
        <Segmented label="Status" options={LOOK} value={status} onChange={look} className="even" />
      </search>
      {error && <Problem>{error}</Problem>}
      {!found && !error && <CardsLoading label="Loading matches" />}
      {found?.off && <Notice title="Friendly matches are off right now">The main matches carry on as usual.</Notice>}
      {found && !found.off && !groups.length && (searching || status
        ? <Notice title="No matches found">{searching ? 'Try fewer letters, or another status.' : 'Nothing with this status yet.'}</Notice>
        : <Notice title="No matches yet">Set up the first one: two teams, a number of overs, and you’re ready to score.</Notice>)}
      {groups.map(([k, title]) => (
        <section key={k} aria-label={title}>
          <h2 className="group-title">{k === 'live' && <span className="lamp" aria-hidden="true" />}{title}</h2>
          <div className="cards">{found[k].matches.map((m) => <MatchCard key={m.id} m={m} />)}</div>
          {found[k].next && <Button wide busy={busy === k} disabled={busy === k} onClick={() => more(k)}>Show more</Button>}
        </section>
      ))}
    </Page>
  );
}

export function MinePage() {
  const { user, askToLogin } = useAuth();
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async (still) => {
    if (!user) return;
    try { const r = await api('/community/mine'); if (still()) { setList(r.matches); setError(null); } } catch (e) { if (still()) setError(e.message); }
  }, [user?.id]);
  usePolled(load);
  if (!user) return <Page title="Your matches | Krikbuzz Live"><Notice level="h1" title="Log in to see your matches" action={<Button variant="primary" onClick={() => askToLogin('', 'login')}>Log in</Button>}>Matches you set up, score or play in are listed here.</Notice></Page>;
  return (
    <Page className="community" title="Your matches | Krikbuzz Live">
      <PageHead title="Your matches" note="Matches you set up, score or play in."><Button to="/community">Browse all</Button><Create /></PageHead>
      {error && <Problem>{error}</Problem>}
      {!list && !error && <CardsLoading label="Loading your matches" />}
      {list && !list.length && <Notice title="Nothing here yet" action={<Create />}>Set up a match, or open an invitation someone sent you.</Notice>}
      <div className="cards">{list?.map((m) => (
        <MatchCard key={m.id} m={m} to={m.status === 'draft' ? `/community/${m.id}/setup` : `/community/${m.id}`}>
          {m.you.scorer && <div className="card-actions">{m.status === 'draft' ? <Button size="sm" to={`/community/${m.id}/setup`}>Carry on setting up</Button> : m.status !== 'completed' && <Button size="sm" to={`/community/${m.id}/score`}>Score</Button>}</div>}
        </MatchCard>
      ))}</div>
    </Page>
  );
}
