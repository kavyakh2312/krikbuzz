import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { Boundary, Button, Notice, Page, Skeleton } from '../components/ui.jsx';
import './community.css';
import { BrowsePage, MinePage } from './Browse.jsx';

const page = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })));
const ViewPage = page(() => import('./View.jsx'), 'ViewPage');
const ScorePage = page(() => import('./Score.jsx'), 'ScorePage');
const SetupPage = page(() => import('./Setup.jsx'), 'SetupPage');
const NewPage = page(() => import('./Setup.jsx'), 'NewPage');
const JoinPage = page(() => import('./Join.jsx'), 'JoinPage');
const ReportsPage = page(() => import('./Reports.jsx'), 'ReportsPage');

/** Everything about friendly matches. The main matches have their own pages and don't load any of this. */
export function CommunityPages() {
  return (
    <Boundary>
      <Suspense fallback={<Page><Skeleton lines={6} /></Page>}>
        <Routes>
          <Route index element={<BrowsePage />} />
          <Route path="mine" element={<MinePage />} />
          <Route path="new" element={<NewPage />} />
          <Route path="join" element={<JoinPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path=":id" element={<ViewPage />} />
          <Route path=":id/setup" element={<SetupPage />} />
          <Route path=":id/score" element={<ScorePage />} />
          <Route path="*" element={<Page title="Page not found | Krikbuzz Live"><Notice level="h1" title="Nothing at this address" action={<Button variant="primary" to="/community">See friendly matches</Button>} /></Page>} />
        </Routes>
      </Suspense>
    </Boundary>
  );
}
