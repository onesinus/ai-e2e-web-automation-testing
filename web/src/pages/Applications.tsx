import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppWindow, Globe, KeyRound, Lock, Pencil, Plus, ShieldCheck, Trash2, AlertTriangle, Eye, EyeOff, Save,
} from 'lucide-react';
import type { Application, AuthProfile, E2ETest } from '@shared/schema';
import { api, type AuthProfilePayload } from '../api';
import { ConfirmModal, Field, KeyValueEditor, Modal, PageLoader, useToast } from '../components/ui';

const EMPTY_APP: Partial<Application> = {
  name: '', baseUrl: 'https://', browser: 'chromium', headless: true,
  viewportWidth: 1280, viewportHeight: 720, defaultTimeoutMs: 15000,
  ignoreHTTPSErrors: false, authProfileId: null, setupTestId: null, env: {},
};

export function ApplicationsPage({ navigate }: { navigate: (path: string) => void }) {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [profiles, setProfiles] = useState<AuthProfile[]>([]);
  const [tests, setTests] = useState<E2ETest[]>([]);
  const [editing, setEditing] = useState<Partial<Application> | null>(null);
  const [deleting, setDeleting] = useState<Application | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const [a, p, t] = await Promise.all([api.listApplications(), api.listAuthProfiles(), api.listTests()]);
      setApps(a); setProfiles(p); setTests(t);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  if (!apps) return <PageLoader />;
  const flows = tests.filter((t) => t.isFlow);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title"><AppWindow size={22} /> Applications</h1>
          <div className="page-sub">Each application profile holds the URL, browser settings, auth and environment for a target you test. Tests reference a profile, so the same steps work across different apps.</div>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={() => setEditing({ ...EMPTY_APP })}><Plus size={15} /> New application</button>
        </div>
      </div>

      {apps.length === 0 ? (
        <div className="card"><div className="empty">
          <div className="empty-icon"><AppWindow size={22} /></div>
          <h3>No applications yet</h3>
          <p>Add the web application you want to test — its base URL and how to sign in.</p>
          <button className="btn btn-primary" onClick={() => setEditing({ ...EMPTY_APP })}><Plus size={15} /> New application</button>
        </div></div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 14 }}>
          {apps.map((app) => {
            const auth = profiles.find((p) => p.id === app.authProfileId);
            const flow = tests.find((t) => t.id === app.setupTestId);
            const testCount = tests.filter((t) => t.applicationId === app.id && !t.isFlow).length;
            return (
              <div className="card card-pad" key={app.id} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <div style={{ fontWeight: 650, fontSize: 15 }}>{app.name}</div>
                    <a href={app.baseUrl} target="_blank" rel="noreferrer" className="small mono" style={{ wordBreak: 'break-all' }}>{app.baseUrl}</a>
                  </div>
                  <div className="row" style={{ gap: 2 }}>
                    <button className="btn-icon" title="Edit" onClick={() => setEditing({ ...app })}><Pencil size={15} /></button>
                    <button className="btn-icon danger" title="Delete" onClick={() => setDeleting(app)}><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="chip-row">
                  <span className="badge badge-muted"><Globe size={11} /> {app.browser}</span>
                  <span className="badge badge-muted">{app.headless ? 'headless' : 'headed'}</span>
                  <span className="badge badge-muted">{app.viewportWidth}×{app.viewportHeight}</span>
                  <span className="badge badge-muted">timeout {(app.defaultTimeoutMs / 1000).toFixed(0)}s</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }} className="small">
                  <div className="row"><KeyRound size={13} className="faint" /><span className="muted">Auth:</span><span>{auth ? <span className="badge badge-purple">{auth.name} · {auth.type}</span> : <span className="faint">none</span>}</span></div>
                  <div className="row"><ShieldCheck size={13} className="faint" /><span className="muted">Setup flow:</span><span>{flow ? flow.name : <span className="faint">none</span>}</span></div>
                  <div className="row"><Lock size={13} className="faint" /><span className="muted">Env vars:</span><span>{Object.keys(app.env).length || <span className="faint">none</span>}</span></div>
                </div>
                <div className="row-between" style={{ marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <span className="small muted">{testCount} test{testCount === 1 ? '' : 's'}</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => navigate('/tests')}>View tests →</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <ApplicationModal
          initial={editing}
          profiles={profiles}
          flows={flows}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
          onManageAuth={() => { setEditing(null); navigate('/auth'); }}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="Delete application?"
          message={<>Delete <strong>{deleting.name}</strong> and its stored secrets? Applications that still have tests cannot be deleted.</>}
          onConfirm={async () => { try { await api.deleteApplication(deleting.id); toast('Application deleted', 'success'); load(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function ApplicationModal({ initial, profiles, flows, onClose, onSaved, onManageAuth }: {
  initial: Partial<Application>; profiles: AuthProfile[]; flows: E2ETest[];
  onClose: () => void; onSaved: () => void; onManageAuth: () => void;
}) {
  const [form, setForm] = useState<Partial<Application>>(initial);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const set = (p: Partial<Application>) => setForm((f) => ({ ...f, ...p }));

  const save = async () => {
    if (!form.name?.trim()) return toast('Name is required', 'error');
    if (!form.baseUrl?.trim()) return toast('Base URL is required', 'error');
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        baseUrl: form.baseUrl.trim().replace(/\/+$/, ''),
        authProfileId: form.authProfileId || null,
        setupTestId: form.setupTestId || null,
      };
      if (form.id) await api.updateApplication(form.id, payload);
      else await api.createApplication(payload);
      toast(form.id ? 'Application updated' : 'Application created', 'success');
      onSaved();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  return (
    <Modal
      title={form.id ? 'Edit application' : 'New application'}
      onClose={onClose}
      wide
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save application'}</button>
      </>}
    >
      <div className="form-grid form-grid-2">
        <Field label="Name">
          <input className="input" value={form.name ?? ''} onChange={(e) => set({ name: e.target.value })} placeholder="Customer portal — staging" autoFocus />
        </Field>
        <Field label="Base URL" hint={<>Available in steps as <code>{'{{baseUrl}}'}</code></>}>
          <input className="input mono" value={form.baseUrl ?? ''} onChange={(e) => set({ baseUrl: e.target.value })} placeholder="https://staging.example.com" />
        </Field>
      </div>

      <div className="section-label">Browser & timeouts</div>
      <div className="form-grid form-grid-3">
        <Field label="Browser">
          <select className="select" value={form.browser ?? 'chromium'} onChange={(e) => set({ browser: e.target.value as Application['browser'] })}>
            <option value="chromium">Chromium</option><option value="firefox">Firefox</option><option value="webkit">WebKit</option>
          </select>
        </Field>
        <Field label="Viewport width">
          <input className="input" type="number" value={form.viewportWidth ?? 1280} onChange={(e) => set({ viewportWidth: Number(e.target.value) || 1280 })} />
        </Field>
        <Field label="Viewport height">
          <input className="input" type="number" value={form.viewportHeight ?? 720} onChange={(e) => set({ viewportHeight: Number(e.target.value) || 720 })} />
        </Field>
      </div>
      <div className="form-grid form-grid-3">
        <Field label="Default step timeout (ms)">
          <input className="input" type="number" value={form.defaultTimeoutMs ?? 15000} onChange={(e) => set({ defaultTimeoutMs: Number(e.target.value) || 15000 })} />
        </Field>
        <label className="checkbox-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
          <input type="checkbox" checked={form.headless ?? true} onChange={(e) => set({ headless: e.target.checked })} /> Headless (recommended)
        </label>
        <label className="checkbox-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
          <input type="checkbox" checked={form.ignoreHTTPSErrors ?? false} onChange={(e) => set({ ignoreHTTPSErrors: e.target.checked })} /> Ignore HTTPS errors
        </label>
      </div>

      <div className="section-label">Authentication & setup</div>
      <div className="form-grid form-grid-2">
        <Field label="Auth profile" hint="Handles browser Basic/Digest sign-in dialog and/or site form login before steps run.">
          <select className="select" value={form.authProfileId ?? ''} onChange={(e) => set({ authProfileId: e.target.value || null })}>
            <option value="">No authentication</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.type})</option>)}
          </select>
        </Field>
        <Field label="Setup flow" hint="A reusable flow (e.g. login, cookie consent) executed before the test's own steps.">
          <select className="select" value={form.setupTestId ?? ''} onChange={(e) => set({ setupTestId: e.target.value || null })}>
            <option value="">None</option>
            {flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </Field>
      </div>
      <button className="btn btn-ghost btn-sm" style={{ width: 'fit-content' }} onClick={onManageAuth}><KeyRound size={13} /> Manage auth profiles & secrets</button>

      <div className="section-label">Environment variables</div>
      <KeyValueEditor
        value={form.env ?? {}}
        onChange={(env) => set({ env })}
        keyPlaceholder="NAME"
        valuePlaceholder="value"
        addLabel="Add environment variable"
      />
      <div className="hint">Reference them in steps as <code>{'{{env.NAME}}'}</code>. For sensitive values (passwords, tokens) use <strong>Secrets</strong> instead — they are encrypted at rest and masked in logs.</div>
    </Modal>
  );
}

/* =================== Auth & Secrets page =================== */

const EMPTY_PROFILE: Partial<AuthProfile> = {
  name: '', type: 'none', username: '', password: '', loginUrl: '',
  userField: '', passField: '', successUrlPattern: '',
  submitLocator: { strategy: 'css', value: 'button[type="submit"]' },
};

const AUTH_TYPE_INFO: Record<string, string> = {
  none: 'No sign-in automation.',
  basic: 'Browser-level HTTP Basic / Digest dialog (the native sign-in popup). Credentials are sent by the browser context.',
  form: 'Sign in through the site\'s own login form (username, password, submit).',
  'basic+form': 'Both layers: answer the browser sign-in dialog first, then sign in on the website form.',
};

export function AuthPage() {
  const [profiles, setProfiles] = useState<AuthProfile[] | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [secrets, setSecrets] = useState<Array<{ id: string; applicationId: string; key: string; createdAt: string }>>([]);
  const [editing, setEditing] = useState<Partial<AuthProfile> | null>(null);
  const [deleting, setDeleting] = useState<AuthProfile | null>(null);
  const [secretApp, setSecretApp] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [secretVal, setSecretVal] = useState('');
  const [savingSecret, setSavingSecret] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const [p, a, s] = await Promise.all([api.listAuthProfiles(), api.listApplications(), api.listSecrets()]);
      setProfiles(p); setApps(a); setSecrets(s);
      setSecretApp((cur) => cur || a[0]?.id || '');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  if (!profiles) return <PageLoader />;

  const saveSecret = async () => {
    if (!secretApp) return toast('Create an application first', 'error');
    if (!secretKey.trim() || !secretVal) return toast('Key and value are required', 'error');
    setSavingSecret(true);
    try {
      await api.saveSecret({ applicationId: secretApp, key: secretKey.trim(), value: secretVal });
      setSecretKey(''); setSecretVal('');
      toast('Secret saved (encrypted at rest)', 'success');
      load();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSavingSecret(false); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title"><KeyRound size={22} /> Auth & Secrets</h1>
          <div className="page-sub">Auth profiles describe how to sign in to an application. Credentials are encrypted with Windows DPAPI (or a local key on other platforms) and are only decrypted inside the isolated test worker at run time.</div>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={() => setEditing({ ...EMPTY_PROFILE })}><Plus size={15} /> New auth profile</button>
        </div>
      </div>

      {profiles.length === 0 ? (
        <div className="card mb-16"><div className="empty">
          <div className="empty-icon"><ShieldCheck size={22} /></div>
          <h3>No auth profiles yet</h3>
          <p>Create a profile if your app has a browser sign-in popup (HTTP Basic/Digest), a website login form, or both.</p>
        </div></div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 14, marginBottom: 22 }}>
          {profiles.map((p) => {
            const usedBy = apps.filter((a) => a.authProfileId === p.id).map((a) => a.name);
            return (
              <div className="card card-pad" key={p.id} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <div style={{ fontWeight: 650, fontSize: 15 }}>{p.name}</div>
                    <div className="small muted">{AUTH_TYPE_INFO[p.type]}</div>
                  </div>
                  <div className="row" style={{ gap: 2 }}>
                    <button className="btn-icon" title="Edit" onClick={() => setEditing({ ...p, password: '' })}><Pencil size={15} /></button>
                    <button className="btn-icon danger" title="Delete" onClick={() => setDeleting(p)}><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="chip-row">
                  <span className="badge badge-purple">{p.type}</span>
                  {p.username && <span className="badge badge-muted"><Lock size={11} /> {p.username}</span>}
                  {p.formUsername && <span className="badge badge-muted"><Lock size={11} /> form: {p.formUsername}</span>}
                  {(p.password || p.formPassword) && <span className="badge badge-muted">password saved</span>}
                </div>
                {p.type !== 'none' && p.type !== 'basic' && (
                  <div className="small muted mono" style={{ lineHeight: 1.6 }}>
                    login: {p.loginUrl || '(baseUrl)'}<br />
                    user: {p.userField || 'input[name="username"]'} · pass: {p.passField || 'input[name="password"]'}
                  </div>
                )}
                <div className="small muted" style={{ marginTop: 'auto' }}>{usedBy.length ? `Used by: ${usedBy.join(', ')}` : 'Not assigned to an application'}</div>
              </div>
            );
          })}
        </div>
      )}

      <div className="section-head"><h2><Lock size={16} /> Application secrets</h2></div>
      <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="card-sub">Key/value secrets for tests — reference them as <code>{'{{secrets.KEY}}'}</code>. Values are write-only: once saved they can only be overwritten or deleted, never read back through the UI or API.</p>
        {apps.length === 0 ? <div className="info-box amber"><AlertTriangle size={15} /> Create an application first, then add secrets to it.</div> : (
          <>
            <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr auto', alignItems: 'end' }}>
              <Field label="Application">
                <select className="select" value={secretApp} onChange={(e) => setSecretApp(e.target.value)}>
                  {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="Key">
                <input className="input mono" value={secretKey} onChange={(e) => setSecretKey(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} placeholder="PASSWORD" />
              </Field>
              <Field label="Value">
                <SecretInput value={secretVal} onChange={setSecretVal} />
              </Field>
              <button className="btn btn-primary" onClick={saveSecret} disabled={savingSecret}><Save size={14} /> Save</button>
            </div>
            {secrets.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {secrets.map((s) => (
                  <div className="secret-row" key={s.id}>
                    <Lock size={14} className="faint" />
                    <span className="key">{s.key}</span>
                    <span className="small muted">· {apps.find((a) => a.id === s.applicationId)?.name ?? 'unknown app'}</span>
                    <span className="small faint" style={{ marginLeft: 'auto' }}>•••••••• encrypted</span>
                    <button className="btn-icon danger" title="Delete secret" onClick={async () => { await api.deleteSecret(s.id); toast('Secret deleted', 'success'); load(); }}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {editing && (
        <AuthProfileModal
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="Delete auth profile?"
          message={<>Delete <strong>{deleting.name}</strong>? Applications using it will be switched to “no authentication”.</>}
          onConfirm={async () => { try { await api.deleteAuthProfile(deleting.id); toast('Auth profile deleted', 'success'); load(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function SecretInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <input className="input mono" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Secret value" autoComplete="new-password" style={{ paddingRight: 34 }} />
      <button type="button" className="btn-icon" onClick={() => setShow((s) => !s)} title={show ? 'Hide' : 'Show'} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)' }}>
        {show ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
    </div>
  );
}

function AuthProfileModal({ initial, onClose, onSaved }: { initial: Partial<AuthProfile>; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Partial<AuthProfile>>(initial);
  const [separateForm, setSeparateForm] = useState(Boolean(initial.formUsername || initial.formPassword));
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const set = (p: Partial<AuthProfile>) => setForm((f) => ({ ...f, ...p }));
  const type = form.type ?? 'none';
  const hasBasic = type === 'basic' || type === 'basic+form';
  const hasForm = type === 'form' || type === 'basic+form';
  const formUsesOwnCreds = hasForm && separateForm;
  // Username/password pair shown at the top is used by Basic, by Form (when no separate creds), or both.
  const topCredsNeeded = hasBasic || (hasForm && !separateForm);

  const save = async () => {
    if (!form.name?.trim()) return toast('Name is required', 'error');
    if (topCredsNeeded && !form.username?.trim()) return toast('Username is required', 'error');
    if (!form.id && topCredsNeeded && !form.password) return toast('Password is required for a new profile', 'error');
    if (formUsesOwnCreds && !form.formUsername?.trim()) return toast('Website form username is required', 'error');
    if (formUsesOwnCreds && !form.id && !form.formPassword) return toast('Website form password is required for a new profile', 'error');
    setSaving(true);
    try {
      const payload: AuthProfilePayload = {
        name: form.name.trim(),
        type,
        username: topCredsNeeded ? form.username?.trim() : undefined,
        password: topCredsNeeded && form.password ? form.password : undefined,
        formUsername: formUsesOwnCreds ? form.formUsername?.trim() : null,
        formPassword: formUsesOwnCreds ? (form.formPassword ? form.formPassword : undefined) : null,
        loginUrl: hasForm ? (form.loginUrl?.trim() || undefined) : undefined,
        userField: hasForm ? (form.userField?.trim() || undefined) : undefined,
        passField: hasForm ? (form.passField?.trim() || undefined) : undefined,
        successUrlPattern: hasForm ? (form.successUrlPattern?.trim() || undefined) : undefined,
        submitLocator: hasForm && form.submitLocator?.value ? form.submitLocator : undefined,
      };
      if (form.id && topCredsNeeded && !form.password) delete payload.password;
      if (form.id) await api.updateAuthProfile(form.id, payload);
      else await api.createAuthProfile(payload);
      toast(form.id ? 'Auth profile updated' : 'Auth profile created', 'success');
      onSaved();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  return (
    <Modal
      title={form.id ? 'Edit auth profile' : 'New auth profile'}
      onClose={onClose}
      wide
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save profile'}</button>
      </>}
    >
      <div className="form-grid form-grid-2">
        <Field label="Profile name">
          <input className="input" value={form.name ?? ''} onChange={(e) => set({ name: e.target.value })} placeholder="Intranet SSO + site login" autoFocus />
        </Field>
      </div>

      <div className="field">
        <label className="label">Sign-in type</label>
        <div className="type-cards">
          {([['none', 'None'], ['basic', 'Browser popup (Basic/Digest)'], ['form', 'Website login form'], ['basic+form', 'Popup + form']] as const).map(([value, label]) => (
            <button key={value} type="button" className={`type-card${type === value ? ' active' : ''}`} onClick={() => set({ type: value })}>
              {value === 'basic' || value === 'basic+form' ? <Lock size={16} /> : <KeyRound size={16} />}
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="hint">{AUTH_TYPE_INFO[type]}</div>
      </div>

      {topCredsNeeded && (
        <>
          <div className="section-label">
            {hasBasic && !hasForm ? 'Browser sign-in popup credentials'
              : !hasBasic && hasForm ? 'Website login credentials'
              : separateForm ? 'Browser sign-in popup credentials (HTTP Basic/Digest)'
              : 'Credentials (used for the popup and the website form)'}
          </div>
          <div className="form-grid form-grid-2">
            <Field label="Username">
              <input className="input" value={form.username ?? ''} onChange={(e) => set({ username: e.target.value })} autoComplete="off" placeholder="qa-user" />
            </Field>
            <Field label="Password" hint={form.id && form.password === '' ? 'Leave blank to keep the saved password.' : 'Encrypted at rest with DPAPI. Never shown again.'}>
              <SecretInput value={form.password ?? ''} onChange={(v) => set({ password: v })} />
            </Field>
          </div>
        </>
      )}

      {hasBasic && hasForm && (
        <label className="checkbox-row">
          <input type="checkbox" checked={separateForm} onChange={(e) => setSeparateForm(e.target.checked)} /> The website login form uses a different username/password
        </label>
      )}

      {formUsesOwnCreds && (
        <>
          <div className="section-label">Website login form credentials</div>
          <div className="form-grid form-grid-2">
            <Field label="Website username">
              <input className="input" value={form.formUsername ?? ''} onChange={(e) => set({ formUsername: e.target.value })} autoComplete="off" placeholder="app-user@example.com" />
            </Field>
            <Field label="Website password" hint={form.id ? 'Leave blank to keep the saved password.' : 'Encrypted at rest. Never shown again.'}>
              <SecretInput value={form.formPassword ?? ''} onChange={(v) => set({ formPassword: v })} />
            </Field>
          </div>
        </>
      )}

      {hasBasic && (
        <div className="info-box">
          <ShieldCheck size={15} />
          <div>The browser sign-in popup is answered automatically by Playwright's <code>httpCredentials</code> (sent to every request from this browser context). No native dialog is shown — works headless.</div>
        </div>
      )}

      {hasForm && (
        <>
          <div className="section-label">Website login form</div>
          <div className="form-grid form-grid-2">
            <Field label="Login page URL" hint={<>Relative to baseUrl or absolute. Blank = <code>{'{{baseUrl}}'}</code>.</>}>
              <input className="input mono" value={form.loginUrl ?? ''} onChange={(e) => set({ loginUrl: e.target.value })} placeholder="/login" />
            </Field>
            <Field label="URL after successful login" hint="Glob or /regex/ — e.g. **/dashboard. Blank = wait for page load only.">
              <input className="input mono" value={form.successUrlPattern ?? ''} onChange={(e) => set({ successUrlPattern: e.target.value })} placeholder="**/dashboard" />
            </Field>
            <Field label="Username field locator" hint={<><code>label=Email</code>, <code>#user</code>, <code>css=input[name=user]</code>. Blank = <code>input[name="username"]</code></>}>
              <input className="input mono" value={form.userField ?? ''} onChange={(e) => set({ userField: e.target.value })} placeholder="label=Username" />
            </Field>
            <Field label="Password field locator" hint={<>Blank = <code>input[name="password"]</code></>}>
              <input className="input mono" value={form.passField ?? ''} onChange={(e) => set({ passField: e.target.value })} placeholder="label=Password" />
            </Field>
          </div>
          <Field label="Submit button locator" hint={<><code>role=button:Sign in</code> means ARIA role + accessible name; plain values are CSS.</>}>
            <input
              className="input mono"
              value={form.submitLocator?.strategy === 'css' ? form.submitLocator.value : (form.submitLocator ? `${form.submitLocator.strategy}=${form.submitLocator.value}${form.submitLocator.name ? ':' + form.submitLocator.name : ''}` : '')}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('role=')) {
                  const [role, ...rest] = v.slice(5).split(':');
                  set({ submitLocator: { strategy: 'role', value: role, name: rest.join(':') || undefined } });
                } else set({ submitLocator: { strategy: 'css', value: v } });
              }}
              placeholder="role=button:Sign in"
            />
          </Field>
        </>
      )}
    </Modal>
  );
}
