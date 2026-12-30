import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, AppWindow, FlaskConical, KeyRound, ListChecks, Settings as SettingsIcon, Zap,
} from 'lucide-react';
import { api } from './api';
import { ToastProvider } from './components/ui';
import { RunsPage, RunDetailPage } from './pages/Runs';
import { TestsPage } from './pages/Tests';
import { TestEditorPage } from './pages/TestEditor';
import { ApplicationsPage, AuthPage } from './pages/Applications';
import { SettingsPage } from './pages/Settings';

function useRoute(): [string, (path: string) => void] {
  const read = () => window.location.hash.replace(/^#/, '') || '/runs';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener('hashchange', onChange);
    if (!window.location.hash) window.location.hash = '#/runs';
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const navigate = useCallback((path: string) => { window.location.hash = `#${path}`; }, []);
  return [route, navigate];
}

function Shell() {
  const [route, navigate] = useRoute();
  const [counts, setCounts] = useState({ tests: 0, activeRuns: 0 });
  const mainRef = useRef<HTMLDivElement>(null);

  const refreshCounts = useCallback(async () => {
    try {
      const [tests, runs] = await Promise.all([api.listTests(), api.listRuns({ limit: 20 })]);
      setCounts({ tests: tests.filter((t) => !t.isFlow).length, activeRuns: runs.filter((r) => r.status === 'running' || r.status === 'queued').length });
    } catch { /* server not ready yet */ }
  }, []);

  useEffect(() => { refreshCounts(); }, [route, refreshCounts]);
  useEffect(() => {
    const t = setInterval(refreshCounts, 3000);
    return () => clearInterval(t);
  }, [refreshCounts]);
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [route]);

  const isActive = (prefix: string) => route === prefix || route.startsWith(prefix + '/');

  const navBtn = (path: string, label: string, Icon: React.ComponentType<{ size?: number }>, badge?: React.ReactNode) => (
    <button className={`nav-item${isActive(path) ? ' active' : ''}`} onClick={() => navigate(path)}>
      <Icon size={16} /> {label}{badge}
    </button>
  );

  const runMatch = route.match(/^\/runs\/([^/]+)$/);
  const testMatch = route.match(/^\/tests\/([^/]+)$/);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><FlaskConical size={18} /></div>
          <div>
            <div className="brand-name">E2E Tester</div>
            <div className="brand-sub">Local automation workbench</div>
          </div>
        </div>

        <div className="nav-section">Workspace</div>
        {navBtn('/runs', 'Runs', Activity, counts.activeRuns > 0 ? <span className="live-dot" title={`${counts.activeRuns} active`} /> : undefined)}
        {navBtn('/tests', 'Tests', ListChecks, counts.tests > 0 ? <span className="count">{counts.tests}</span> : undefined)}
        {navBtn('/applications', 'Applications', AppWindow)}

        <div className="nav-section">Configuration</div>
        {navBtn('/auth', 'Auth & Secrets', KeyRound)}
        {navBtn('/settings', 'Settings', SettingsIcon)}

        <div className="sidebar-footer">
          <div className="status-line"><span className="local-dot" /> Local server · 127.0.0.1</div>
          <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 5 }}><Zap size={11} /> Playwright · Chromium ready</div>
        </div>
      </aside>

      <main className="main" ref={mainRef}>
        {runMatch ? <RunDetailPage id={runMatch[1]} navigate={navigate} />
          : testMatch ? <TestEditorPage id={testMatch[1]} navigate={navigate} />
          : route === '/tests' ? <TestsPage navigate={navigate} />
          : route === '/applications' ? <ApplicationsPage navigate={navigate} />
          : route === '/auth' ? <AuthPage />
          : route === '/settings' ? <SettingsPage />
          : <RunsPage navigate={navigate} />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
