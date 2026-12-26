import { useCallback, useState } from 'react';
import { Button, PageHead } from '../components/ui.jsx';
import { api } from '../services/api.js';
import { Create, usePolled } from './Browse.jsx';
import './community.css';
import { MatchCard } from './parts.jsx';

const MOST = 6;

/** Friendly matches on the home page, below the main ones and never mixed with them. */
export function CommunitySection() {
  const [found, setFound] = useState(null);
  const load = useCallback(async (still) => {
    // If this fails, the section stays as it is: the main matches above matter more.
    try { const r = await api(`/community/matches?limit=${MOST}`); if (still()) setFound(r); } catch { /* asked again soon */ }
  }, []);
  usePolled(load);
  if (!found || found.enabled === false) return null;
  const list = [...found.live.matches, ...found.upcoming.matches, ...found.completed.matches].slice(0, MOST);
  return (
    <section className="home-community" aria-labelledby="community-title">
      <PageHead level="h2" id="community-title" title="Community matches" note="Real friendly matches, scored by the people playing them."><Button to="/community">See all</Button><Create /></PageHead>
      {list.length ? <div className="cards">{list.map((m) => <MatchCard key={m.id} m={m} />)}</div>
        : <p className="muted">None yet. Set up your own match and score it ball by ball.</p>}
    </section>
  );
}
