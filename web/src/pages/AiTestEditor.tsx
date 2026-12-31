import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, BrainCircuit, CheckCircle2, Eye, Info, KeyRound, Play, Save, Settings as SettingsIcon, Sparkles, Target,
} from 'lucide-react';
import type { Application, E2ETest } from '@shared/schema';
import { api, type AppSettings } from '../api';
import { useToast } from '../components/ui';

const PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  'openai-compatible': 'OpenAI-compatible',
};

type Readiness = { ready: boolean; label: string; hint: string };

function getReadiness(s: AppSettings | null): Readiness {
  if (!s) return { ready: false, label: 'Loading…', hint: 'Loading AI provider settings…' };
  const provider = s.llmProvider || 'openai';
  const label = `${PROVIDER_LABELS[provider] ?? provider}${s.llmModel ? ` · ${s.llmModel}` : ''}`;
  if (provider === 'openai-compatible') {
    const ready = Boolean(s.llmModel.trim() && s.llmBaseUrl.trim());
    return {
      ready, label,
      hint: ready ? `Endpoint: ${s.llmBaseUrl}` : 'Set a base URL (e.g. http://localhost:11434/v1) and model in Settings.',
    };
  }
  if (!s.llmApiKeyConfigured) {
    return { ready: false, label, hint: `Add your ${PROVIDER_LABELS[provider] ?? provider} API key in Settings to run AI tests.` };
  }
  if (!s.llmModel.trim()) return { ready: false, label, hint: 'Set a model name in Settings.' };
  return { ready: true, label, hint: 'API key saved (encrypted).' };
}

/**
 * Editor for AI prompt tests: the "test" is a plain-English goal plus a safety budget.
 * The actual browser actions are chosen dynamically by the LLM at run time.
 */
export function AiTestEditor({ test, apps, navigate }: { test: E2ETest; apps: Application[]; navigate: (path: string) => void }) {
  const [form, setForm] = useState<E2ETest>(test);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const toast = useToast();

  useEffect(() => { api.getSettings().then(setSettings).catch(() => setSettings(null)); }, []);

  const patch = useCallback((p: Partial<E2ETest>) => {
    setForm((f) => ({ ...f, ...p }));
    setDirty(true);
  }, []);

  const save = useCallback(async (silent = false): Promise<E2ETest | null> => {
    if (!form.name.trim()) { toast('Test name is required', 'error'); return null; }
    if (!form.prompt.trim()) { toast('Describe what the AI should test', 'error'); return null; }
    setSaving(true);
    try {
      const saved = await api.updateTest(form.id, {
        name: form.name.trim(), description: form.description, applicationId: form.applicationId,
        mode: 'ai', prompt: form.prompt.trim(), maxSteps: form.maxSteps, isFlow: false,
        timeoutMs: form.timeoutMs, retries: form.retries, tags: form.tags, detailedReport: form.detailedReport,
      });
      setForm({ ...saved, prompt: saved.prompt });
      setDirty(false);
      if (!silent) toast('AI test saved', 'success');
      return saved;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
      return null;
    } finally { setSaving(false); }
  }, [form, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  const app = useMemo(() => apps.find((a) => a.id === form.applicationId), [apps, form.applicationId]);
  const readiness = getReadiness(settings);

  const run = async () => {
    if (!form.prompt.trim()) { toast('Describe what the AI should test', 'error'); return; }
    if (settings && !readiness.ready) {
      toast(readiness.hint, 'error');
      return;
    }
    setStarting(true);
    try {
      const saved = dirty ? await save(true) : form;
      if (!saved) { setStarting(false); return; }
      const run = await api.startRun(saved.id);
      navigate(`/runs/${run.id}`);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); setStarting(false); }
  };

  return (
    <div className="page">
      <button className="back-link mb-12" onClick={() => navigate('/tests')}><ArrowLeft size={14} /> All tests</button>

      <div className="editor-header">
        <div className="title-row">
          <input className="title-input" value={form.name} onChange={(e) => patch({ name: e.target.value })} placeholder="AI test name" />
          <div className="header-actions">
            {dirty && <span className="small" style={{ color: 'var(--amber)', display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="dirty-dot" /> Unsaved changes</span>}
            <button className="btn" onClick={() => save()} disabled={saving || !dirty}>
              <Save size={14} /> {saving ? 'Saving…' : 'Save'}
            </button>
            <button className="btn btn-primary" onClick={run} disabled={starting}>
              <Sparkles size={14} /> {starting ? 'Starting…' : 'Run with AI'}
            </button>
          </div>
        </div>
        <div className="row wrap small muted" style={{ gap: 8 }}>
          {app ? <span className="badge badge-accent">{app.name}</span> : <span className="badge badge-failed">Application missing</span>}
          <span className="badge badge-purple"><Sparkles size={10} /> AI prompt test</span>
          <span>version {form.version}</span>
          <span>·</span>
          <span>up to {form.maxSteps} AI actions</span>
          <span>·</span>
          <span>LLM: {readiness.label}</span>
          {form.retries > 0 && <><span>·</span><span>{form.retries} retr{form.retries === 1 ? 'y' : 'ies'}</span></>}
        </div>
      </div>

      {settings && !readiness.ready && (
        <div className="info-box amber mb-16">
          <AlertTriangle size={15} />
          <div className="grow">
            <strong>AI provider not ready.</strong> {readiness.hint}
          </div>
          <button className="btn btn-sm" onClick={() => navigate('/settings')}><SettingsIcon size={13} /> Open settings</button>
        </div>
      )}

      <div className="editor-grid">
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad ai-prompt-card">
            <div className="section-head" style={{ marginBottom: 8 }}>
              <h2><Target size={16} /> Goal prompt</h2>
              <span className="small faint">Plain English — no selectors or steps needed</span>
            </div>
            <textarea
              className="textarea ai-prompt-textarea"
              rows={11}
              value={form.prompt}
              onChange={(e) => patch({ prompt: e.target.value })}
              placeholder={'Describe what the AI should do and what it must verify.\n\nExample: Open the Pricing page from the navigation, choose the monthly plan for 2 users, and verify the total shows $20 per month.'}
            />
            <div className="ai-prompt-examples">
              <span className="small faint">Try a prompt like:</span>
              {[
                'Sign in is already handled — open Settings from the user menu, switch the theme to Dark, and verify the page background changed.',
                'Add the product “Running shoes” to the cart, open the cart, and verify the subtotal equals the product price.',
                'Open the Contact page, submit the form with an empty email, and verify a validation message appears.',
              ].map((example) => (
                <button key={example} type="button" className="example-chip" onClick={() => patch({ prompt: example })}>
                  {example}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 10 }}>
              Variables are filled in before the prompt is sent: <code>{'{{baseUrl}}'}</code>, <code>{'{{env.NAME}}'}</code>, <code>{'{{myVar}}'}</code> (test variables). Vault secrets are <strong>never</strong> sent to the LLM — sign-in is handled separately by the application's auth profile.
            </div>
          </div>

          <div className="card card-pad">
            <h3 className="card-title"><BrainCircuit size={15} /> How an AI test runs</h3>
            <div className="ai-steps">
              <div className="ai-step">
                <span className="ai-step-num">1</span>
                <div><strong><Eye size={13} /> Observe</strong><p>A fresh browser session signs in using the app's auth profile, opens the start page, and extracts the visible text plus every interactive element as a compact text snapshot.</p></div>
              </div>
              <div className="ai-step">
                <span className="ai-step-num">2</span>
                <div><strong><Sparkles size={13} /> Decide &amp; act</strong><p>The LLM receives your goal and the snapshot, then picks exactly one action (click, fill, select, check, press, navigate, scroll, wait). The runner executes it and the loop repeats with the new page.</p></div>
              </div>
              <div className="ai-step">
                <span className="ai-step-num">3</span>
                <div><strong><CheckCircle2 size={13} /> Prove &amp; report</strong><p>The LLM may finish only with <em>passed</em> or <em>failed</em> plus a summary of what it observed. Every action is logged with timing; the final screenshot and a Playwright trace on failure are attached to the run.</p></div>
              </div>
            </div>
            <div className="info-box mt-16">
              <Info size={15} />
              <div>
                <strong>Dynamic by design:</strong> the actions are chosen at run time, so the same prompt can adapt when the UI changes. Results can vary slightly between runs — use a <strong>manual test</strong> when you need an exact, deterministic step sequence. Stuck at the step limit? Raise <em>Max AI actions</em> or make the goal more specific.
              </div>
            </div>
          </div>
        </div>

        <div className="side-card">
          <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            <h3 className="card-title">AI test settings</h3>
            <div className="field">
              <label className="label">Description <span className="optional">· optional</span></label>
              <textarea className="textarea" rows={2} value={form.description} onChange={(e) => patch({ description: e.target.value })} placeholder="Why this test exists" />
            </div>
            <div className="field">
              <label className="label">Application</label>
              <select className="select" value={form.applicationId} onChange={(e) => patch({ applicationId: e.target.value })}>
                {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              {app && (
                <div className="hint">
                  <span className="mono">{app.baseUrl}</span><br />
                  {app.headless ? 'headless' : 'headed'} {app.browser} · {app.viewportWidth}×{app.viewportHeight}
                  {app.authProfileId ? ' · uses the app’s auth profile' : ' · no auth profile configured'}
                </div>
              )}
            </div>
            <div className="form-grid form-grid-2">
              <div className="field">
                <label className="label">Max AI actions</label>
                <input className="input" type="number" min={1} max={50} value={form.maxSteps} onChange={(e) => patch({ maxSteps: Math.max(1, Math.min(50, Number(e.target.value) || 20)) })} />
              </div>
              <div className="field">
                <label className="label">Retries on failure</label>
                <select className="select" value={form.retries} onChange={(e) => patch({ retries: Number(e.target.value) })}>
                  {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            </div>
            <div className="form-grid form-grid-2">
              <div className="field">
                <label className="label">Overall timeout (ms)</label>
                <input className="input" type="number" min={5000} step={5000} value={form.timeoutMs} onChange={(e) => patch({ timeoutMs: Math.max(5000, Number(e.target.value) || 180000) })} />
              </div>
              <div className="field">
                <label className="label">Tags <span className="optional">· commas</span></label>
                <input className="input" value={form.tags.join(', ')} onChange={(e) => patch({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })} placeholder="smoke, ai" />
              </div>
            </div>
            <div className="field">
              <label className="checkbox-row" title="Capture a screenshot and observed values (URL, title, visible page text, AI plan/summary) after every AI action. Off by default to keep runs fast and small.">
                <input type="checkbox" checked={form.detailedReport} onChange={(e) => patch({ detailedReport: e.target.checked })} /> Detailed report — screenshot every action &amp; capture evidence
              </label>
              <div className="hint">When on, every AI action keeps a screenshot plus the page URL, visible text and plan/summary in the run page and PDF report.</div>
            </div>
            {app?.setupTestId && (
              <div className="info-box amber">
                <AlertTriangle size={15} />
                <div>This application has a setup flow configured. Setup flows run for manual tests only — AI tests rely on the auth profile for sign-in.</div>
              </div>
            )}
          </div>

          <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="card-title"><KeyRound size={14} /> AI provider</h3>
            <div className="kv"><span className="k">Provider</span><span>{PROVIDER_LABELS[settings?.llmProvider ?? 'openai'] ?? settings?.llmProvider}</span></div>
            <div className="kv"><span className="k">Model</span><span className="mono small">{settings?.llmModel || '—'}</span></div>
            <div className="kv"><span className="k">Status</span><span>{readiness.ready ? <span className="badge badge-passed"><CheckCircle2 size={10} /> ready</span> : <span className="badge badge-failed">not configured</span>}</span></div>
            <button className="btn btn-sm" style={{ width: 'fit-content' }} onClick={() => navigate('/settings')}><SettingsIcon size={13} /> AI settings</button>
            <div className="hint">One provider/key is shared by all AI tests and stored encrypted on this machine. Each run reads it fresh in the worker.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
