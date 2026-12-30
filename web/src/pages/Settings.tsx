import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Database, FolderOpen, Save, Settings as SettingsIcon, Sparkles, Terminal } from 'lucide-react';
import { api } from '../api';
import { Field, PageLoader, useToast } from '../components/ui';

export function SettingsPage() {
  const [settings, setSettings] = useState<{ maxConcurrentRuns: number; llmProvider: string; llmModel: string; llmApiKeyConfigured: boolean } | null>(null);
  const [maxConcurrent, setMaxConcurrent] = useState(1);
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => {
    api.getSettings().then((s) => {
      setSettings(s); setMaxConcurrent(s.maxConcurrentRuns); setProvider(s.llmProvider); setModel(s.llmModel);
    }).catch((e) => toast(e instanceof Error ? e.message : String(e), 'error'));
  }, [toast]);

  if (!settings) return <PageLoader />;

  const save = async () => {
    setSaving(true);
    try {
      await api.updateSettings({ maxConcurrentRuns: maxConcurrent, llmProvider: provider, llmModel: model, ...(apiKey ? { llmApiKey: apiKey } : {}) });
      setApiKey('');
      setSettings(await api.getSettings());
      toast('Settings saved', 'success');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title"><SettingsIcon size={22} /> Settings</h1>
          <div className="page-sub">Runner behaviour, AI authoring provider and local data locations.</div>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save settings'}</button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <h3 className="card-title"><Cpu size={15} /> Runner</h3>
            <p className="card-sub">Runs execute in isolated worker processes with their own browser instance. Queued runs start as slots free up.</p>
          </div>
          <div className="form-grid form-grid-2">
            <Field label="Max concurrent runs" hint="Keep at 1–2 on a laptop. Each running test uses a full browser.">
              <select className="select" value={maxConcurrent} onChange={(e) => setMaxConcurrent(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'run' : 'runs'} at a time</option>)}
              </select>
            </Field>
          </div>
        </div>

        <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="row-between">
            <div>
              <h3 className="card-title"><Sparkles size={15} /> AI authoring (Phase 2)</h3>
              <p className="card-sub">Bring your own API key. Used to turn plain-English scenarios into editable steps and to suggest locator fixes. Credentials and snapshots never include vault secrets.</p>
            </div>
            {settings.llmApiKeyConfigured && <span className="badge badge-passed"><CheckCircle2 size={11} /> key saved</span>}
          </div>
          <div className="form-grid form-grid-3">
            <Field label="Provider">
              <select className="select" value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai-compatible">OpenAI-compatible endpoint</option>
              </select>
            </Field>
            <Field label="Model">
              <input className="input mono" value={model} onChange={(e) => setModel(e.target.value)} placeholder="gpt-4.1-mini" />
            </Field>
            <Field label="API key" hint={settings.llmApiKeyConfigured ? 'A key is saved (encrypted). Leave blank to keep it.' : 'Stored encrypted at rest.'}>
              <input className="input mono" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={settings.llmApiKeyConfigured ? '••••••••••••' : 'sk-…'} autoComplete="new-password" />
            </Field>
          </div>
          <div className="info-box"><Sparkles size={15} /><div>The natural-language → steps generator is not wired in this MVP yet. Your provider settings are stored now so the feature can use them when enabled.</div></div>
        </div>

        <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 className="card-title"><Database size={15} /> Local data</h3>
          <div className="kv"><span className="k"><Database size={13} style={{ verticalAlign: -2, marginRight: 6 }} />Database</span><span className="mono small">data/e2e.db (SQLite)</span></div>
          <div className="kv"><span className="k"><FolderOpen size={13} style={{ verticalAlign: -2, marginRight: 6 }} />Run artifacts</span><span className="mono small">data/artifacts/&lt;runId&gt;/</span></div>
          <div className="kv"><span className="k"><Terminal size={13} style={{ verticalAlign: -2, marginRight: 6 }} />Trace viewer (manual)</span><span className="mono small">npx playwright show-trace data/artifacts/&lt;runId&gt;/trace.zip</span></div>
          <hr className="divider" style={{ margin: '2px 0' }} />
          <div className="small muted">The server binds to <code>127.0.0.1</code> only. Secrets and auth passwords are encrypted per Windows user via DPAPI. Run artifacts are kept on disk until you delete the <code>data/artifacts</code> folder.</div>
        </div>
      </div>
    </div>
  );
}
