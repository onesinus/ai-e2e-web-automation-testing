import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, GitBranch, Info, Play, Plus, Save, Sparkles,
} from 'lucide-react';
import {
  createStep, STEP_CATEGORIES, STEP_LABELS, type Application, type E2ETest, type Step, type StepType,
} from '@shared/schema';
import { api, newId } from '../api';
import { PageLoader, useToast } from '../components/ui';
import { STEP_ICONS, StepCard } from '../components/StepEditor';
import { AiTestEditor } from './AiTestEditor';

export function TestEditorPage({ id, navigate }: { id: string; navigate: (path: string) => void }) {
  const [test, setTest] = useState<E2ETest | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [flows, setFlows] = useState<E2ETest[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const toast = useToast();
  const pendingScroll = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [t, a, all] = await Promise.all([api.getTest(id), api.listApplications(), api.listTests()]);
      setTest(t); setApps(a); setFlows(all.filter((x) => x.isFlow && x.id !== t.id));
    } catch { setNotFound(true); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (pendingScroll.current) {
      const el = document.getElementById(`step-${pendingScroll.current}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      pendingScroll.current = null;
    }
  });

  const patch = useCallback((p: Partial<E2ETest>) => {
    setTest((t) => (t ? { ...t, ...p } : t));
    setDirty(true);
  }, []);

  const save = useCallback(async (silent = false): Promise<E2ETest | null> => {
    if (!test) return null;
    if (!test.name.trim()) { toast('Test name is required', 'error'); return null; }
    setSaving(true);
    try {
      const saved = await api.updateTest(test.id, {
        name: test.name.trim(), description: test.description, applicationId: test.applicationId,
        steps: test.steps, variables: test.variables, timeoutMs: test.timeoutMs,
        retries: test.retries, tags: test.tags, isFlow: test.isFlow, detailedReport: test.detailedReport,
      });
      setTest(saved);
      setDirty(false);
      if (!silent) toast('Test saved', 'success');
      return saved;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
      return null;
    } finally { setSaving(false); }
  }, [test, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  const run = async () => {
    setStarting(true);
    try {
      const saved = dirty ? await save(true) : test;
      if (!saved) { setStarting(false); return; }
      if (!saved.steps.length) { toast('Add at least one step before running', 'error'); setStarting(false); return; }
      const run = await api.startRun(saved.id);
      navigate(`/runs/${run.id}`);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setStarting(false); }
  };

  const setSteps = (steps: Step[]) => patch({ steps });
  const updateStep = (stepId: string, next: Step) => setSteps(test!.steps.map((s) => (s.id === stepId ? next : s)));
  const moveStep = (index: number, dir: -1 | 1) => {
    const next = [...test!.steps];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setSteps(next);
  };
  const duplicateStep = (index: number) => {
    const copy: Step = { ...test!.steps[index], id: newId() };
    const next = [...test!.steps];
    next.splice(index + 1, 0, copy);
    setSteps(next);
    setExpanded(copy.id);
  };
  const deleteStep = (stepId: string) => {
    setSteps(test!.steps.filter((s) => s.id !== stepId));
    if (expanded === stepId) setExpanded(null);
  };
  const addStep = (type: StepType) => {
    const step = createStep(type, newId());
    setSteps([...test!.steps, step]);
    setExpanded(step.id);
    pendingScroll.current = step.id;
  };

  const app = useMemo(() => apps.find((a) => a.id === test?.applicationId), [apps, test?.applicationId]);

  if (test?.mode === 'ai') return <AiTestEditor key={test.id} test={test} apps={apps} navigate={navigate} />;

  if (notFound) return (
    <div className="page"><div className="empty">
      <div className="empty-icon"><AlertTriangle size={22} /></div>
      <h3>Test not found</h3>
      <button className="btn" onClick={() => navigate('/tests')}><ArrowLeft size={14} /> Back to tests</button>
    </div></div>
  );
  if (!test) return <PageLoader />;

  return (
    <div className="page">
      <button className="back-link mb-12" onClick={() => navigate('/tests')}><ArrowLeft size={14} /> All tests</button>

      <div className="editor-header">
        <div className="title-row">
          <input className="title-input" value={test.name} onChange={(e) => patch({ name: e.target.value })} placeholder="Test name" />
          <div className="header-actions">
            {dirty && <span className="small" style={{ color: 'var(--amber)', display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="dirty-dot" /> Unsaved changes</span>}
            <button className="btn" onClick={() => save()} disabled={saving || !dirty}>
              <Save size={14} /> {saving ? 'Saving…' : 'Save'}
            </button>
            <button className="btn btn-primary" onClick={run} disabled={starting}>
              <Play size={14} /> {starting ? 'Starting…' : 'Run test'}
            </button>
          </div>
        </div>
        <div className="row wrap small muted" style={{ gap: 8 }}>
          {app ? <span className="badge badge-accent">{app.name}</span> : <span className="badge badge-failed">Application missing</span>}
          {test.isFlow && <span className="badge badge-purple"><GitBranch size={10} /> reusable flow</span>}
          <span>version {test.version}</span>
          <span>·</span>
          <span>{test.steps.length} step{test.steps.length === 1 ? '' : 's'}</span>
          <span>·</span>
          <span>timeout {(test.timeoutMs / 1000).toFixed(0)}s</span>
          {test.retries > 0 && <><span>·</span><span>{test.retries} retr{test.retries === 1 ? 'y' : 'ies'}</span></>}
        </div>
      </div>

      <div className="editor-grid">
        <div style={{ minWidth: 0 }}>
          {test.steps.length === 0 ? (
            <div className="card"><div className="empty">
              <div className="empty-icon"><Plus size={22} /></div>
              <h3>No steps yet</h3>
              <p>Start with a <strong>Navigate</strong> step to open the page, then add interactions and assertions below.</p>
            </div></div>
          ) : (
            <div className="step-list">
              {test.steps.map((step, index) => (
                <div key={step.id} id={`step-${step.id}`}>
                  <StepCard
                    step={step}
                    index={index}
                    total={test.steps.length}
                    expanded={expanded === step.id}
                    onToggle={() => setExpanded(expanded === step.id ? null : step.id)}
                    onChange={(next) => updateStep(step.id, next)}
                    onMove={(dir) => moveStep(index, dir)}
                    onDuplicate={() => duplicateStep(index)}
                    onDelete={() => deleteStep(step.id)}
                    flows={flows}
                  />
                </div>
              ))}
            </div>
          )}

          <div className="add-step-panel">
            <div className="add-step-title"><Plus size={14} /> Add a step</div>
            <div className="add-step-groups">
              {Object.entries(STEP_CATEGORIES).map(([category, types]) => (
                <div className="add-step-group" key={category}>
                  <span className="add-step-group-label">{category}</span>
                  {types.map((type) => {
                    const Icon = STEP_ICONS[type];
                    return (
                      <button key={type} className="add-step-btn" onClick={() => addStep(type)} title={STEP_LABELS[type]}>
                        <Icon size={13} /> {STEP_LABELS[type]}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="info-box mt-16">
            <Sparkles size={15} />
            <div>
              <strong>Prefer plain English?</strong> Create an <strong>AI prompt test</strong> from Tests → New test, describe the goal, and an LLM will drive the browser dynamically on every run. Manual tests like this one stay deterministic and editable step by step.
            </div>
          </div>
        </div>

        <div className="side-card">
          <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            <h3 className="card-title">Test settings</h3>
            <div className="field">
              <label className="label">Description</label>
              <textarea className="textarea" rows={2} value={test.description} onChange={(e) => patch({ description: e.target.value })} placeholder="What this test verifies" />
            </div>
            <div className="field">
              <label className="label">Application</label>
              <select className="select" value={test.applicationId} onChange={(e) => patch({ applicationId: e.target.value })}>
                {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              {app && (
                <div className="hint">
                  <span className="mono">{app.baseUrl}</span> → <code>{'{{baseUrl}}'}</code><br />
                  {app.headless ? 'headless' : 'headed'} {app.browser} · {app.viewportWidth}×{app.viewportHeight} · step timeout {(app.defaultTimeoutMs / 1000).toFixed(0)}s
                </div>
              )}
            </div>
            <div className="form-grid form-grid-2">
              <div className="field">
                <label className="label">Test timeout (ms)</label>
                <input className="input" type="number" min={1000} step={1000} value={test.timeoutMs} onChange={(e) => patch({ timeoutMs: Math.max(1000, Number(e.target.value) || 60000) })} />
              </div>
              <div className="field">
                <label className="label">Retries on failure</label>
                <select className="select" value={test.retries} onChange={(e) => patch({ retries: Number(e.target.value) })}>
                  {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            </div>
            <div className="field">
              <label className="label">Tags <span className="optional">· comma separated</span></label>
              <input className="input" value={test.tags.join(', ')} onChange={(e) => patch({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} placeholder="smoke, checkout" />
            </div>
            <label className="checkbox-row" title="Flows are reusable step sequences (e.g. login) that run inside other tests">
              <input type="checkbox" checked={test.isFlow} onChange={(e) => patch({ isFlow: e.target.checked })} /> Reusable flow (not a standalone test)
            </label>
            <div className="field">
              <label className="checkbox-row" title="Capture a screenshot and observed values (URL, page text, assertion actual values, extracted data, API responses) after every step. Off by default to keep runs fast and small.">
                <input type="checkbox" checked={test.detailedReport} onChange={(e) => patch({ detailedReport: e.target.checked })} /> Detailed report — screenshot every step &amp; capture evidence
              </label>
              <div className="hint">Off by default for speed and storage. When on, each step keeps its own screenshot plus expected/actual values, displayed text and extracted data in the run page and PDF report.</div>
            </div>
          </div>

          <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="card-title">Variables</h3>
            <p className="card-sub" style={{ fontSize: 12 }}>Available in every step as <code>{'{{name}}'}</code>.</p>
            <VariablesEditor value={test.variables} onChange={(variables) => patch({ variables })} />
            <hr className="divider" style={{ margin: '2px 0' }} />
            <div className="hint" style={{ lineHeight: 1.7 }}>
              <code>{'{{baseUrl}}'}</code> app URL<br />
              <code>{'{{env.NAME}}'}</code> app env var<br />
              <code>{'{{secrets.NAME}}'}</code> encrypted secret<br />
              <code>{'{{stepName}}'}</code> result of an Extract step
            </div>
          </div>

          <div className="card card-pad">
            <h3 className="card-title"><Info size={14} /> Tips</h3>
            <ul className="small muted" style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.75 }}>
              <li>Use <code>role</code> or <code>label</code> locators — they survive redesigns better than CSS.</li>
              <li>Add a CSS fallback locator for elements you don't control.</li>
              <li>Assertions auto-wait; avoid fixed <em>Wait</em> steps.</li>
              <li>Press <span className="kbd">Ctrl</span>+<span className="kbd">S</span> to save.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

function VariablesEditor({ value, onChange }: { value: Record<string, string>; onChange: (next: Record<string, string>) => void }) {
  const entries = Object.entries(value);
  const rename = (oldKey: string, newKey: string) => {
    const next: Record<string, string> = {};
    for (const [k, v] of entries) { if (k === oldKey) { if (newKey) next[newKey] = v; } else next[k] = v; }
    onChange(next);
  };
  const add = () => {
    let i = 1; let k = `var${i}`;
    while (k in value) { i++; k = `var${i}`; }
    onChange({ ...value, [k]: '' });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {entries.map(([k, v], idx) => (
        <div className="var-row" key={idx}>
          <input className="input mono" defaultValue={k} placeholder="name" onBlur={(e) => { if (e.target.value !== k) rename(k, e.target.value.replace(/[^a-zA-Z0-9_]/g, '')); }} />
          <input className="input mono" value={v} placeholder="value" onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
          <button className="btn-icon danger" title="Remove" onClick={() => { const next = { ...value }; delete next[k]; onChange(next); }}>×</button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" style={{ width: 'fit-content' }} onClick={add}><Plus size={13} /> Add variable</button>
    </div>
  );
}
