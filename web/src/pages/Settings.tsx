import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Database, FolderOpen, PlugZap, Save, Settings as SettingsIcon, Sparkles, Terminal, XCircle } from 'lucide-react';
import { api, type AppSettings } from '../api';
import { Field, PageLoader, useToast } from '../components/ui';

const DEFAULT_MODEL: Record<string, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  'openai-compatible': '',
};
const MODEL_PLACEHOLDER: Record<string, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  'openai-compatible': 'llama3.1:8b',
};
const BASE_URL_PLACEHOLDER: Record<string, string> = {
  openai: 'https://api.openai.com/v1 (default)',
  anthropic: 'https://api.anthropic.com (default)',
  'openai-compatible': 'http://localhost:11434/v1',
};

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [maxConcurrent, setMaxConcurrent] = useState(1);
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('gpt-4o-mini');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const toast = useToast();

  useEffect(() => {
    api.getSettings().then((s) => {
      setSettings(s);
      setMaxConcurrent(s.maxConcurrentRuns);
      setProvider(s.llmProvider || 'openai');
      setModel(s.llmModel || DEFAULT_MODEL[s.llmProvider || 'openai'] || '');
      setBaseUrl(s.llmBaseUrl || '');
    }).catch((e) => toast(e instanceof Error ? e.message : String(e), 'error'));
  }, [toast]);

  if (!settings) return <PageLoader />;

  const changeProvider = (next: string) => {
    setProvider(next);
    // Swap in the new provider's default model when the field is empty or still holds another provider's default.
    if (!model.trim() || Object.values(DEFAULT_MODEL).includes(model)) setModel(DEFAULT_MODEL[next] ?? '');
    setTestResult(null);
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateSettings({
        maxConcurrentRuns: maxConcurrent, llmProvider: provider, llmModel: model,
        llmBaseUrl: baseUrl, ...(apiKey ? { llmApiKey: apiKey } : {}),
      });
      setApiKey('');
      setSettings(await api.getSettings());
      setTestResult(null);
      toast('Settings saved', 'success');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlm({ llmProvider: provider, llmModel: model, llmBaseUrl: baseUrl, ...(apiKey ? { llmApiKey: apiKey } : {}) });
      setTestResult({ ok: true, message: `Connected — the model replied: “${res.reply}”` });
    } catch (e) {
      setTestResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally { setTesting(false); }
  };

  const needsKey = provider !== 'openai-compatible';

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title"><SettingsIcon size={22} /> Settings</h1>
          <div className="page-sub">Runner behaviour, AI provider for prompt-driven tests, and local data locations.</div>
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
              <h3 className="card-title"><Sparkles size={15} /> AI prompt tests — bring your own key</h3>
              <p className="card-sub">Used by AI prompt tests: the LLM looks at a text snapshot of the live page and chooses each browser action. <strong>OpenAI is the default.</strong> Manual tests never call an LLM.</p>
            </div>
            {settings.llmApiKeyConfigured && <span className="badge badge-passed"><CheckCircle2 size={11} /> key saved</span>}
          </div>
          <div className="form-grid form-grid-3">
            <Field label="Provider">
              <select className="select" value={provider} onChange={(e) => changeProvider(e.target.value)}>
                <option value="openai">OpenAI (default)</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai-compatible">OpenAI-compatible endpoint</option>
              </select>
            </Field>
            <Field label="Model">
              <input className="input mono" value={model} onChange={(e) => { setModel(e.target.value); setTestResult(null); }} placeholder={MODEL_PLACEHOLDER[provider]} />
            </Field>
            <Field
              label={needsKey ? 'API key' : 'API key (optional)'}
              hint={settings.llmApiKeyConfigured ? 'A key is saved (encrypted). Leave blank to keep it.' : needsKey ? 'Stored encrypted at rest (DPAPI).' : 'Only if your endpoint requires one. Stored encrypted.'}
            >
              <input className="input mono" type="password" value={apiKey} onChange={(e) => { setApiKey(e.target.value); setTestResult(null); }} placeholder={settings.llmApiKeyConfigured ? '••••••••••••' : needsKey ? 'sk-…' : 'not required for local models'} autoComplete="new-password" />
            </Field>
          </div>
          <Field
            label={provider === 'openai-compatible' ? 'Base URL' : 'Base URL (optional override)'}
            hint={provider === 'openai-compatible'
              ? 'Required for compatible endpoints. Use the /v1 URL, e.g. http://localhost:11434/v1 (Ollama) or http://localhost:1234/v1 (LM Studio).'
              : `Leave blank for the default (${BASE_URL_PLACEHOLDER[provider].replace(' (default)', '')}). For Azure/proxy gateways enter the full base URL.`}
          >
            <input className="input mono" value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); setTestResult(null); }} placeholder={BASE_URL_PLACEHOLDER[provider]} />
          </Field>

          <div className="row wrap">
            <button className="btn" onClick={testConnection} disabled={testing}>
              <PlugZap size={14} /> {testing ? 'Testing connection…' : 'Test connection'}
            </button>
            <span className="small faint">Sends a tiny “reply OK” request using the values above (and the saved key if the field is blank).</span>
          </div>
          {testResult && (
            <div className={`info-box${testResult.ok ? ' green' : ' amber'}`}>
              {testResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
              <div style={{ wordBreak: 'break-word' }}>{testResult.message}</div>
            </div>
          )}

          <div className="info-box">
            <Sparkles size={15} />
            <div>
              <strong>How it works:</strong> AI tests run in a real browser in dynamic mode — at each step the model sees the current page's URL, visible text and interactive elements, picks one action, and repeats until it can prove your goal passed or failed. It only needs an API key (and a model, pre-filled to <code>gpt-4o-mini</code> for OpenAI). API keys and vault secrets are never sent to the model.
            </div>
          </div>
        </div>

        <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 className="card-title"><Database size={15} /> Local data</h3>
          <div className="kv"><span className="k"><Database size={13} style={{ verticalAlign: -2, marginRight: 6 }} />Database</span><span className="mono small">data/e2e.db (SQLite)</span></div>
          <div className="kv"><span className="k"><FolderOpen size={13} style={{ verticalAlign: -2, marginRight: 6 }} />Run artifacts</span><span className="mono small">data/artifacts/&lt;runId&gt;/</span></div>
          <div className="kv"><span className="k"><Terminal size={13} style={{ verticalAlign: -2, marginRight: 6 }} />Trace viewer (manual)</span><span className="mono small">npx playwright show-trace data/artifacts/&lt;runId&gt;/trace.zip</span></div>
          <hr className="divider" style={{ margin: '2px 0' }} />
          <div className="small muted">The server binds to <code>127.0.0.1</code> only. Secrets, auth passwords and the LLM API key are encrypted per Windows user via DPAPI. Run artifacts are kept on disk until you delete the <code>data/artifacts</code> folder.</div>
        </div>
      </div>
    </div>
  );
}
