import { useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useAuth } from '../context/auth.jsx';
import { theme, useTheme } from '../theme.js';
import { Icon, Logo, Seam } from './icons.jsx';
import { toast } from './Toasts.jsx';
import { Button } from './ui.jsx';

/** A button with a small panel under it. Closes on Escape, a press elsewhere, or when focus moves on. */
function Menu({ className, label, tip, face, children }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const button = useRef(null);
  const id = useId();
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!root.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { setOpen(false); button.current.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={root} onBlur={(e) => { if (open && e.relatedTarget && !root.current.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" ref={button} className={className} aria-label={label} aria-expanded={open} aria-controls={id} data-tip={open ? undefined : tip} onClick={() => setOpen(!open)}>{face}</button>
      {open && <div className="menu-panel" id={id}>{children(() => { setOpen(false); button.current.focus(); })}</div>}
    </div>
  );
}

const CHOICES = [['system', 'device', 'System', 'Follows your device'], ['light', 'sun', 'Light', 'A day match'], ['dark', 'moon', 'Dark', 'Under lights']];

function ThemeMenu() {
  const { choice, shown } = useTheme();
  const name = CHOICES.find(([k]) => k === choice)[2];
  return (
    <Menu className="icon-btn" label={`Theme: ${name}`} tip="Theme" face={<Icon name={shown === 'dark' ? 'moon' : 'sun'} />}>
      {() => (
        <fieldset className="choices">
          <legend>Theme</legend>
          {CHOICES.map(([k, icon, text, note]) => (
            <label key={k}>
              <input type="radio" name="theme" value={k} checked={choice === k} onChange={() => theme.choose(k)} />
              <Icon name={icon} /><span>{text}<small>{note}</small></span><Icon name="check" size={18} />
            </label>
          ))}
        </fieldset>
      )}
    </Menu>
  );
}

function AccountMenu({ user, logout }) {
  return (
    <Menu className="account" label={`Account: ${user.name}`} face={<><span className="avatar" aria-hidden="true">{[...user.name][0].toUpperCase()}</span><span className="account-name">{user.name}</span><Icon name="down" size={16} /></>}>
      {() => (
        <>
          <p className="menu-who"><b>{user.name}</b><span>{user.email}</span></p>
          <Link className="menu-item" to="/community/mine"><Icon name="bat" />Your matches</Link>
          {user.role === 'admin' && <Link className="menu-item" to="/admin"><Icon name="control" />Match control</Link>}
          <button type="button" className="menu-item" onClick={() => { logout(); toast('You’re logged out.'); }}><Icon name="leave" />Log out</button>
        </>
      )}
    </Menu>
  );
}

export function Header() {
  const { user, askToLogin, logout } = useAuth();
  return (
    <header className="top">
      <a className="skip" href="#main">Skip to content</a>
      <div className="wrap">
        <Link to="/" className="brand"><Logo /><span>Krikbuzz Live</span></Link>
        <nav className="places" aria-label="Main">
          <NavLink className="nav-link" to="/" end>Matches</NavLink>
          <NavLink className="nav-link" to="/community">Community</NavLink>
          {user?.role === 'admin' && <NavLink className="nav-link" to="/admin">Match control</NavLink>}
        </nav>
        <div className="tools">
          <ThemeMenu />
          {user ? <AccountMenu user={user} logout={logout} /> : <Button size="sm" onClick={() => askToLogin('', 'login')}>Log in</Button>}
        </div>
      </div>
      <Seam />
    </header>
  );
}

export const Footer = () => (
  <footer className="foot">
    <Seam />
    <div className="wrap">
      <p>The main matches are simulated: their teams, players and results are made up. Friendly matches are scored by the people playing them.</p>
      <nav className="foot-links" aria-label="Footer"><Link to="/">Matches</Link><Link to="/community">Community</Link></nav>
    </div>
  </footer>
);
