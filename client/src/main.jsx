import '@fontsource-variable/sofia-sans/wght.css';
import '@fontsource-variable/sofia-sans-extra-condensed/wght.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/match.css';
import './styles/pages.css';
import { lazy, StrictMode, Suspense, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation, useNavigationType } from 'react-router';
import { LoginDialog } from './components/Dialogs.jsx';
import { Footer, Header } from './components/Header.jsx';
import { Toasts } from './components/Toasts.jsx';
import { Boundary, Button, Notice, Page, Skeleton } from './components/ui.jsx';
import { AuthProvider } from './context/auth.jsx';
import { HomePage } from './pages/Home.jsx';
import { MatchPage } from './pages/Match.jsx';

const CommunityPages = lazy(() => import('./community/Community.jsx').then((m) => ({ default: m.CommunityPages })));
const AdminPage = lazy(() => import('./pages/Admin.jsx').then((m) => ({ default: m.AdminPage })));

/** A new page starts at the top, and the keyboard and screen reader start with it. Going back keeps its place. */
function Arrive() {
  const { pathname } = useLocation();
  const how = useNavigationType();
  const from = useRef(pathname);
  useEffect(() => {
    if (from.current === pathname) return;
    from.current = pathname;
    if (how !== 'POP') window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname, how]);
  return null;
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Header />
        <Arrive />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/match/:id" element={<MatchPage />} />
          <Route path="/admin" element={<Boundary><Suspense fallback={<Page className="admin" title="Match control | Krikbuzz Live"><Skeleton lines={6} /></Page>}><AdminPage /></Suspense></Boundary>} />
          <Route path="/community/*" element={<Boundary><Suspense fallback={<Page title="Community matches | Krikbuzz Live"><Skeleton lines={6} /></Page>}><CommunityPages /></Suspense></Boundary>} />
          <Route path="*" element={<Page title="Page not found | Krikbuzz Live"><Notice level="h1" title="Nothing at this address" action={<Button variant="primary" to="/">Go to the live matches</Button>}>Check the address, or start from the home page.</Notice></Page>} />
        </Routes>
        <Footer />
        <LoginDialog />
        <Toasts />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
