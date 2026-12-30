import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy, Download, FileCode2, GitBranch, ListChecks, Pencil, Play, Plus, Search, Sparkles, Trash2, AppWindow, Info,
} from 'lucide-react';
import type { Application, E2ETest, Run } from '@shared/schema';
import { api, timeAgo } from '../api';
import { ConfirmModal, Field, Modal, PageLoader, StatusBadge, useToast } from '../components/ui';

export function TestsPage({ navigate }: { navigate: (path: string) => void }) {
  const [tests, setTests] = useState<E2ETest[] | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [query, setQuery] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<E2ETest | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const [t, a, r] = await Promise.all([api.listTests(), api.listApplications(), api.listRuns({ limit: 100 })]);
      setTests(t); setApps(a); setRuns(r);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const lastRunByTest = useMemo(() => {
    const map = new Map<string, Run>();
    for (const r of runs) if (!map.has(r.testId)) map.set(r.testId, r);
    return map;
  }, [runs]);

  const filtered = useMemo(() => {
    if (!tests) return [];
    const q = query.trim().toLowerCase();
    return tests.filter((t) =>
      (!appFilter || t.applicationId === appFilter) &&
      (!q || t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || t.prompt.toLowerCase().includes(q) || t.tags.some((tag) => tag.toLowerCase().includes(q))));
  }, [tests, query, appFilter]);

  if (!tests) return <PageLoader />;

  const runTest = async (test: E2ETest) => {
    setStarting(test.id);
    try {
      const run = await api.startRun(test.id);
      navigate(`/runs/${run.id}`);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setStarting(null); }
  };

  const exportTest = async (test: E2ETest) => {
    try {
      const data = await api.exportTest(test.id);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${test.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title"><ListChecks size={22} /> Tests</h1>
          <div className="page-sub">Choose a <strong>manual test</strong> with deterministic visual steps, or an <strong>AI prompt test</strong> where an LLM drives the browser from a plain-English goal on every run.</div>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={apps.length === 0} title={apps.length === 0 ? 'Create an application first' : undefined}>
            <Plus size={15} /> New test
          </button>
        </div>
      </div>

      {apps.length === 0 && (
        <div className="info-box amber mb-16">
          <Info size={15} />
          <div>You need at least one application profile before creating a test. <button className="btn btn-sm" style={{ marginLeft: 8 }} onClick={() => navigate('/applications')}><AppWindow size={13} /> Add an application</button></div>
        </div>
      )}

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input className="input" placeholder="Search tests, tags, descriptions…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {apps.length > 1 && (
          <select className="select" style={{ width: 220 }} value={appFilter} onChange={(e) => setAppFilter(e.target.value)}>
            <option value="">All applications</option>
            {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
      </div>

      <div className="card">
        {filtered.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><ListChecks size={22} /></div>
            <h3>{tests.length ? 'No tests match' : 'No tests yet'}</h3>
            <p>{tests.length ? 'Try a different search or application filter.' : 'Create your first test — build steps manually in the visual builder, or describe a goal and let an LLM drive the browser.'}</p>
            {!tests.length && apps.length > 0 && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={15} /> New test</button>}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Test</th><th>Application</th><th>Mode</th><th>Last run</th><th style={{ textAlign: 'right' }}>Actions</th></tr>
              </thead>
              <tbody>
                {filtered.map((test) => {
                  const app = apps.find((a) => a.id === test.applicationId);
                  const last = lastRunByTest.get(test.id);
                  return (
                    <tr key={test.id} className="clickable" onClick={() => navigate(`/tests/${test.id}`)}>
                      <td>
                        <div className="cell-main row" style={{ gap: 6 }}>
                          {test.name}
                          {test.mode === 'ai' && <span className="badge badge-purple"><Sparkles size={10} /> AI</span>}
                          {test.isFlow && <span className="badge badge-purple"><GitBranch size={10} /> flow</span>}
                        </div>
                        {(test.description || test.prompt || test.tags.length > 0) && (
                          <div className="cell-sub truncate" style={{ maxWidth: 460 }}>
                            {(test.mode === 'ai' ? (test.description || test.prompt) : test.description)}{(test.description || (test.mode === 'ai' && test.prompt)) && test.tags.length ? ' · ' : ''}{test.tags.map((t) => `#${t}`).join(' ')}
                          </div>
                        )}
                      </td>
                      <td className="muted">{app?.name ?? <span className="faint">missing app</span>}</td>
                      <td className="muted">
                        {test.mode === 'ai'
                          ? <span className="badge badge-purple"><Sparkles size={10} /> prompt · max {test.maxSteps} actions</span>
                          : <span className="badge badge-muted">{test.steps.length} steps</span>}
                      </td>
                      <td>
                        {last ? (
                          <div className="row wrap" style={{ gap: 6 }}>
                            <StatusBadge status={last.status} />
                            <span className="small faint" title={last.finishedAt ?? last.startedAt ?? ''}>{timeAgo(last.finishedAt ?? last.startedAt)}</span>
                          </div>
                        ) : <span className="faint small">never run</span>}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="cell-actions">
                          <button className="btn btn-sm btn-primary" disabled={starting === test.id} onClick={() => runTest(test)} title="Run test">
                            <Play size={12} /> {starting === test.id ? 'Starting…' : 'Run'}
                          </button>
                          <button className="btn-icon" title="Edit" onClick={() => navigate(`/tests/${test.id}`)}><Pencil size={15} /></button>
                          <button className="btn-icon" title="Duplicate" onClick={async () => { try { await api.duplicateTest(test.id); toast('Test duplicated', 'success'); load(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }}><Copy size={15} /></button>
                          <button className="btn-icon" title="Export JSON" onClick={() => exportTest(test)}><Download size={15} /></button>
                          <button className="btn-icon danger" title="Delete" onClick={() => setDeleting(test)}><Trash2 size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {creating && <NewTestModal apps={apps} onClose={() => setCreating(false)} onCreated={(t) => { setCreating(false); navigate(`/tests/${t.id}`); }} />}
      {deleting && (
        <ConfirmModal
          title="Delete test?"
          message={<>Delete <strong>{deleting.name}</strong>? Its run history stays, but the test definition is removed permanently.</>}
          onConfirm={async () => { try { await api.deleteTest(deleting.id); toast('Test deleted', 'success'); load(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function NewTestModal({ apps, onClose, onCreated }: { apps: Application[]; onClose: () => void; onCreated: (t: E2ETest) => void }) {
  const [mode, setMode] = useState<'manual' | 'ai' | null>(null);
  const [name, setName] = useState('');
  const [applicationId, setApplicationId] = useState(apps[0]?.id ?? '');
  const [description, setDescription] = useState('');
  const [prompt, setPrompt] = useState('');
  const [maxSteps, setMaxSteps] = useState(20);
  const [isFlow, setIsFlow] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const create = async () => {
    if (!mode) return toast('Choose Manual test or AI prompt test', 'error');
    if (!name.trim()) return toast('Name is required', 'error');
    if (!applicationId) return toast('Choose an application', 'error');
    if (mode === 'ai' && !prompt.trim()) return toast('Describe what the AI should test', 'error');
    setSaving(true);
    try {
      const test = mode === 'ai'
        ? await api.createTest({ name: name.trim(), applicationId, description, mode: 'ai', prompt: prompt.trim(), maxSteps, timeoutMs: 180000 })
        : await api.createTest({ name: name.trim(), applicationId, description, mode: 'manual', isFlow });
      toast(mode === 'ai' ? 'AI test created' : 'Manual test created', 'success');
      onCreated(test);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setSaving(false); }
  };

  return (
    <Modal
      title="New test — choose how to create it"
      wide
      onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={create} disabled={saving || !mode}>
          {mode === 'ai' ? <Sparkles size={14} /> : <FileCode2 size={14} />}
          {saving ? 'Creating…' : mode === 'ai' ? 'Create AI prompt test' : mode === 'manual' ? 'Create manual test' : 'Pick an option above'}
        </button>
      </>}
    >
      <div className="mode-cards">
        <button type="button" className={`mode-card${mode === 'manual' ? ' active' : ''}`} onClick={() => setMode('manual')}>
          <span className="mode-card-icon"><FileCode2 size={20} /></span>
          <span className="mode-card-title">Manual test</span>
          <span className="mode-card-desc">Build deterministic steps in the visual builder — navigate, click, fill, assert, extract, and reuse flows. No LLM needed.</span>
          <span className="mode-card-tag">Full control · repeatable · fast</span>
        </button>
        <button type="button" className={`mode-card${mode === 'ai' ? ' active' : ''}`} onClick={() => setMode('ai')}>
          <span className="mode-card-icon ai"><Sparkles size={20} /></span>
          <span className="mode-card-title">AI prompt test <span className="badge badge-purple">LLM</span></span>
          <span className="mode-card-desc">Describe the outcome in plain English. On every run an LLM looks at the live page and chooses each browser action until it can prove the goal passed or failed.</span>
          <span className="mode-card-tag">No selectors · adapts to the page · needs an LLM key</span>
        </button>
      </div>

      {!mode && <div className="info-box"><Info size={15} /><div>Pick one of the two options above to continue.</div></div>}

      {mode && (
        <>
          <Field label="Test name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={mode === 'ai' ? 'Checkout with a saved card' : 'Login and open dashboard'} autoFocus onKeyDown={(e) => { if (e.key === 'Enter' && mode === 'manual') create(); }} />
          </Field>
          <Field label="Application">
            <select className="select" value={applicationId} onChange={(e) => setApplicationId(e.target.value)}>
              {apps.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.baseUrl}</option>)}
            </select>
          </Field>
          {mode === 'ai' ? (
            <>
              <Field label="Goal prompt" hint={<>Describe what to do and what to verify. The AI starts at the app's base URL (after sign-in), sees the page as text, and reports passed only when the goal is proven. Avoid putting passwords here — use the app's auth profile.</>}>
                <textarea
                  className="textarea ai-prompt-input"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={5}
                  placeholder={'Example: Open the Pricing page from the navigation, choose the monthly plan for 2 users, and verify the total shows $20 per month.'}
                />
              </Field>
              <Field label="Max AI actions" hint="Safety budget: the run fails if the AI has not finished after this many actions. 10–25 works for most scenarios.">
                <input className="input" type="number" min={1} max={50} value={maxSteps} onChange={(e) => setMaxSteps(Math.max(1, Math.min(50, Number(e.target.value) || 20)))} style={{ maxWidth: 140 }} />
              </Field>
            </>
          ) : (
            <Field label="Description" optional>
              <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this test verifies" rows={2} />
            </Field>
          )}
          {mode === 'manual' && (
            <label className="checkbox-row">
              <input type="checkbox" checked={isFlow} onChange={(e) => setIsFlow(e.target.checked)} /> Reusable flow (e.g. login) — hidden from normal test runs, selectable via “Run flow” steps and app setup
            </label>
          )}
        </>
      )}
    </Modal>
  );
}
