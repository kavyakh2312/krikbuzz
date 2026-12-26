import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button, Notice, Page, Problem, Skeleton } from '../components/ui.jsx';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';

const AS = { scorer: 'You’ll be able to score it, ball by ball.', viewer: 'You’ll be able to watch it live.' };

/** Opens an invitation. The secret is after the # in the address, which browsers never send to a server. */
export function JoinPage() {
  const { hash } = useLocation();
  const [secret] = useState(() => hash.slice(1));
  const { user, askToLogin } = useAuth();
  const [link, setLink] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = useNavigate();
  useEffect(() => { api('/community/invites/open', { method: 'POST', body: { secret } }).then(setLink).catch(setError); }, [secret]);
  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const { id } = await api('/community/invites/accept', { method: 'POST', body: { secret } });
      go(`/community/${id}`, { replace: true });
    } catch (e) { setError(e); setBusy(false); }
  }
  return (
    <Page className="invite" title="Invitation | Krikbuzz Live">
      {!link && !error && <Skeleton lines={3} label="Opening the invitation" />}
      {!link && error && <Notice level="h1" title="This link doesn’t work" action={<Button variant="primary" to="/community">See friendly matches</Button>}>{error.status === 400 ? 'Part of the address is missing. Ask for the link again, and copy all of it.' : error.message}</Notice>}
      {link && (
        <Notice level="h1" title={`Join ${link.match.name}`} action={user ? <Button variant="primary" size="lg" busy={busy} disabled={busy} onClick={accept}>Join the match</Button> : <Button variant="primary" size="lg" onClick={() => askToLogin('The match admin sees your name when you join.')}>Create an account or log in</Button>}>
          {link.match.teams.join(' against ')}. {link.role === 'player' ? `You’ll be joined to ${link.player} in the team.` : AS[link.role]} The match admin will see the name on your account.
        </Notice>
      )}
      {link && error && <Problem>{error.message}</Problem>}
    </Page>
  );
}
