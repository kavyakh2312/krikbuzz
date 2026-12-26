import { memo, useEffect, useState } from 'react';
import { useAuth } from '../context/auth.jsx';
import { api } from '../services/api.js';
import { Icon } from './icons.jsx';
import { Button } from './ui.jsx';

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const WicketAlerts = memo(function WicketAlerts({ matchId }) {
  const { user, askToLogin } = useAuth();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (supported) navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then((s) => setOn(Boolean(s))).catch(() => {});
  }, []);
  if (!supported) return null;

  async function toggle() {
    if (!user) { askToLogin('Create an account to get wicket alerts.'); return; }
    setNote('');
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const current = await reg.pushManager.getSubscription();
      if (current) {
        await api(`/matches/${matchId}/push`, { method: 'DELETE', body: { endpoint: current.endpoint } });
        await current.unsubscribe();
        setOn(false);
        return;
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        setNote('Notifications are blocked for this site. Allow them in your browser settings.');
        return;
      }
      const { key } = await api('/push/key');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      const { endpoint, keys } = sub.toJSON();
      await api(`/matches/${matchId}/push`, { method: 'POST', body: { endpoint, keys } });
      setOn(true);
      setNote('On for the next three hours, at most one alert a minute.');
    } catch (e) { setNote(e.message || "Alerts couldn't be turned on in this browser."); } finally { setBusy(false); }
  }
  return (
    <section className="alerts" aria-label="Wicket alerts">
      <Icon name="bell" size={22} />
      <div><h2>Wicket alerts</h2><p className="muted small" role="status">{note || (on ? 'You get a notification when a wicket falls.' : 'A notification when a wicket falls, even with this page closed.')}</p></div>
      <Button size="sm" busy={busy} disabled={busy} onClick={toggle}>{on ? 'Turn off' : 'Turn on'}</Button>
    </section>
  );
});
