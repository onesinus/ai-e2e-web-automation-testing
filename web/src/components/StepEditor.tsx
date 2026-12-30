import React, { useState } from 'react';
import {
  Braces, Camera, Check, ChevronDown, ChevronRight, ChevronUp, Compass, Copy, Eye, GitBranch,
  Keyboard, List, MousePointerClick, Network, Plus, Scissors, ShieldCheck, Timer, Trash2, Type, X,
} from 'lucide-react';
import {
  STEP_LABELS, summarizeStep,
  type E2ETest, type Locator, type LocatorStrategy, type Step, type StepType,
} from '@shared/schema';

export const STEP_ICONS: Record<StepType, React.ComponentType<{ size?: number }>> = {
  navigate: Compass, click: MousePointerClick, fill: Type, selectOption: List, check: Check,
  press: Keyboard, waitFor: Eye, assert: ShieldCheck, extract: Scissors, setVariable: Braces,
  screenshot: Camera, wait: Timer, subFlow: GitBranch, apiRequest: Network,
};

const STRATEGIES: { value: LocatorStrategy; label: string; placeholder: string; needsName?: boolean }[] = [
  { value: 'role', label: 'ARIA role', placeholder: 'button', needsName: true },
  { value: 'label', label: 'Label', placeholder: 'Email address' },
  { value: 'placeholder', label: 'Placeholder', placeholder: 'you@example.com' },
  { value: 'text', label: 'Visible text', placeholder: 'Sign in' },
  { value: 'testId', label: 'Test ID', placeholder: 'submit-button' },
  { value: 'title', label: 'Title attr', placeholder: 'Close dialog' },
  { value: 'css', label: 'CSS selector', placeholder: '#login-form input[name="user"]' },
  { value: 'xpath', label: 'XPath', placeholder: '//button[@id="submit"]' },
];

const ROLES = ['button', 'link', 'heading', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'option', 'menuitem', 'tab', 'dialog', 'alert', 'img', 'navigation', 'main', 'banner', 'form', 'table', 'row', 'cell', 'switch', 'slider', 'status', 'list', 'listitem', 'article', 'region'];

function LocatorRow({ locator, onChange, onRemove, autoFocus }: {
  locator: Locator; onChange: (next: Locator) => void; onRemove?: () => void; autoFocus?: boolean;
}) {
  const meta = STRATEGIES.find((s) => s.value === locator.strategy) ?? STRATEGIES[0];
  return (
    <div className="locator-row">
      <select
        className="select"
        value={locator.strategy}
        onChange={(e) => {
          const strategy = e.target.value as LocatorStrategy;
          onChange({ strategy, value: locator.value, name: strategy === 'role' ? (locator.name ?? '') : undefined });
        }}
      >
        {STRATEGIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
      <input
        className="input mono"
        list={locator.strategy === 'role' ? 'e2e-role-options' : undefined}
        value={locator.value}
        autoFocus={autoFocus}
        placeholder={meta.placeholder}
        onChange={(e) => onChange({ ...locator, value: e.target.value })}
      />
      {meta.needsName ? (
        <input
          className="input"
          value={locator.name ?? ''}
          placeholder="Accessible name (optional)"
          onChange={(e) => onChange({ ...locator, name: e.target.value })}
        />
      ) : <span />}
      {onRemove ? (
        <button className="btn-icon danger" onClick={onRemove} title="Remove fallback"><X size={14} /></button>
      ) : <span />}
    </div>
  );
}

export function LocatorEditor({ locator, fallbacks, onChange, title = 'Locator' }: {
  locator: Locator;
  fallbacks?: Locator[];
  onChange: (locator: Locator, fallbacks?: Locator[]) => void;
  title?: string;
}) {
  const fbs = fallbacks ?? [];
  return (
    <div className="locator-box">
      <div className="locator-box-head">
        <span className="label" style={{ margin: 0 }}>{title}</span>
        <span className="hint">Prefer ARIA role / label / test ID over CSS for resilience</span>
      </div>
      <LocatorRow locator={locator} onChange={(l) => onChange(l, fbs)} />
      {fbs.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="hint">Fallbacks — tried in order if the primary locator matches nothing</span>
          {fbs.map((fb, i) => (
            <div className="fallback-row" key={i}>
              <select
                className="select"
                value={fb.strategy}
                onChange={(e) => {
                  const strategy = e.target.value as LocatorStrategy;
                  const next = [...fbs];
                  next[i] = { strategy, value: fb.value, name: strategy === 'role' ? (fb.name ?? '') : undefined };
                  onChange(locator, next);
                }}
              >
                {STRATEGIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
              <input
                className="input mono"
                value={fb.value}
                placeholder={STRATEGIES.find((s) => s.value === fb.strategy)?.placeholder}
                onChange={(e) => { const next = [...fbs]; next[i] = { ...fb, value: e.target.value }; onChange(locator, next); }}
              />
              {fb.strategy === 'role' ? (
                <input
                  className="input"
                  value={fb.name ?? ''}
                  placeholder="Accessible name"
                  onChange={(e) => { const next = [...fbs]; next[i] = { ...fb, name: e.target.value }; onChange(locator, next); }}
                />
              ) : <span />}
              <button className="btn-icon danger" onClick={() => onChange(locator, fbs.filter((_, idx) => idx !== i))} title="Remove fallback"><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
      <button
        className="btn btn-ghost btn-sm"
        style={{ width: 'fit-content' }}
        onClick={() => onChange(locator, [...fbs, { strategy: 'css', value: '' }])}
      >
        <Plus size={13} /> Add fallback locator
      </button>
      <datalist id="e2e-role-options">{ROLES.map((r) => <option key={r} value={r} />)}</datalist>
    </div>
  );
}

function StepFields({ step, onChange, flows }: { step: Step; onChange: (next: Step) => void; flows: E2ETest[] }) {
  const patch = (p: Record<string, unknown>) => onChange({ ...step, ...p } as Step);
  const loc = (locator: Locator, fallbacks?: Locator[]) => patch({ locator, fallbacks: fallbacks && fallbacks.length ? fallbacks : undefined });

  switch (step.type) {
    case 'navigate':
      return (
        <div className="form-grid form-grid-2">
          <Field label="URL" hint={<>Use <code>{'{{baseUrl}}'}</code> to stay portable across apps and environments.</>}>
            <input className="input mono" value={step.url} onChange={(e) => patch({ url: e.target.value })} placeholder="{{baseUrl}}/login" />
          </Field>
          <Field label="Wait until">
            <select className="select" value={step.waitUntil ?? 'load'} onChange={(e) => patch({ waitUntil: e.target.value })}>
              <option value="load">load — full page loaded (default)</option>
              <option value="domcontentloaded">domcontentloaded</option>
              <option value="networkidle">networkidle</option>
              <option value="commit">commit</option>
            </select>
          </Field>
        </div>
      );
    case 'click':
      return (
        <>
          <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          <div className="form-grid form-grid-3">
            <Field label="Mouse button">
              <select className="select" value={step.button ?? 'left'} onChange={(e) => patch({ button: e.target.value })}>
                <option value="left">Left</option><option value="right">Right</option><option value="middle">Middle</option>
              </select>
            </Field>
            <label className="checkbox-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
              <input type="checkbox" checked={Boolean(step.force)} onChange={(e) => patch({ force: e.target.checked })} /> Force click
            </label>
          </div>
        </>
      );
    case 'fill':
      return (
        <>
          <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          <Field label="Value" hint={<>Supports variables: <code>{'{{myVar}}'}</code>, <code>{'{{secrets.NAME}}'}</code>, <code>{'{{env.NAME}}'}</code></>}>
            <input className="input mono" value={step.value} onChange={(e) => patch({ value: e.target.value })} placeholder="hello@example.com" />
          </Field>
        </>
      );
    case 'selectOption':
      return (
        <>
          <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          <Field label="Option value or label">
            <input className="input mono" value={step.value} onChange={(e) => patch({ value: e.target.value })} placeholder="us-east" />
          </Field>
        </>
      );
    case 'check':
      return (
        <>
          <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          <label className="checkbox-row">
            <input type="checkbox" checked={step.checked} onChange={(e) => patch({ checked: e.target.checked })} /> Check the element (uncheck if disabled)
          </label>
        </>
      );
    case 'press':
      return (
        <>
          <Field label="Key" hint="e.g. Enter, Tab, Escape, ArrowDown, Control+A">
            <input className="input mono" value={step.key} onChange={(e) => patch({ key: e.target.value })} list="e2e-key-options" placeholder="Enter" />
            <datalist id="e2e-key-options">{['Enter', 'Tab', 'Escape', 'Backspace', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Control+A', 'Control+C', 'Control+V'].map((k) => <option key={k} value={k} />)}</datalist>
          </Field>
          {step.locator ? (
            <LocatorEditor title="Locator (optional — focuses this element first)" locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          ) : (
            <button className="btn btn-ghost btn-sm" style={{ width: 'fit-content' }} onClick={() => patch({ locator: { strategy: 'css', value: '' } })}>
              <Plus size={13} /> Target a specific element
            </button>
          )}
        </>
      );
    case 'waitFor': {
      const needsLocator = step.expectation !== 'url';
      return (
        <>
          <div className="form-grid form-grid-2">
            <Field label="Wait until">
              <select className="select" value={step.expectation} onChange={(e) => patch({ expectation: e.target.value })}>
                <option value="visible">Element is visible</option>
                <option value="hidden">Element is hidden / detached</option>
                <option value="enabled">Element is enabled</option>
                <option value="disabled">Element is disabled</option>
                <option value="text">Element contains text</option>
                <option value="url">Page URL matches</option>
              </select>
            </Field>
            {(step.expectation === 'url' || step.expectation === 'text') && (
              <Field label={step.expectation === 'url' ? 'URL pattern (glob or /regex/)' : 'Text'}>
                <input className="input mono" value={step.value ?? ''} onChange={(e) => patch({ value: e.target.value })} placeholder={step.expectation === 'url' ? '**/dashboard' : 'Welcome'} />
              </Field>
            )}
          </div>
          {needsLocator && step.locator && (
            <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          )}
        </>
      );
    }
    case 'assert': {
      const needsLocator = step.assertion !== 'url';
      const expectedLabel: Record<string, string> = {
        visible: 'Expected', hidden: 'Expected', enabled: 'Expected', url: 'Expected URL (glob or /regex/)',
        text: 'Exact text', containsText: 'Text fragment', value: 'Input value', attribute: 'Attribute value', count: 'Number of matches',
      };
      return (
        <>
          <div className="form-grid form-grid-2">
            <Field label="Assertion">
              <select className="select" value={step.assertion} onChange={(e) => patch({ assertion: e.target.value })}>
                <option value="visible">Is visible</option>
                <option value="hidden">Is hidden</option>
                <option value="enabled">Is enabled</option>
                <option value="text">Has exact text</option>
                <option value="containsText">Contains text</option>
                <option value="value">Has input value</option>
                <option value="attribute">Has attribute value</option>
                <option value="url">Page URL matches</option>
                <option value="count">Locator matches count</option>
              </select>
            </Field>
            {step.assertion === 'attribute' && (
              <Field label="Attribute name">
                <input className="input mono" value={step.attribute ?? ''} onChange={(e) => patch({ attribute: e.target.value })} placeholder="href" />
              </Field>
            )}
          </div>
          {needsLocator && step.locator && (
            <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          )}
          {step.assertion !== 'visible' && step.assertion !== 'hidden' && step.assertion !== 'enabled' && (
            <Field label={expectedLabel[step.assertion] ?? 'Expected'}>
              {step.assertion === 'count' ? (
                <input className="input" type="number" min={0} value={step.expected} onChange={(e) => patch({ expected: e.target.value })} placeholder="1" />
              ) : (
                <input className="input mono" value={step.expected} onChange={(e) => patch({ expected: e.target.value })} placeholder="Welcome back" />
              )}
            </Field>
          )}
        </>
      );
    }
    case 'extract':
      return (
        <>
          <LocatorEditor locator={step.locator} fallbacks={step.fallbacks} onChange={loc} />
          <div className="form-grid form-grid-3">
            <Field label="Extract">
              <select className="select" value={step.extract} onChange={(e) => patch({ extract: e.target.value })}>
                <option value="text">Text content</option>
                <option value="value">Input value</option>
                <option value="attribute">Attribute</option>
              </select>
            </Field>
            {step.extract === 'attribute' && (
              <Field label="Attribute">
                <input className="input mono" value={step.attribute ?? ''} onChange={(e) => patch({ attribute: e.target.value })} placeholder="href" />
              </Field>
            )}
            <Field label="Save as variable" hint={<>Reuse as <code>{`{{${step.variable || 'name'}}}`}</code></>}>
              <input className="input mono" value={step.variable} onChange={(e) => patch({ variable: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })} placeholder="orderId" />
            </Field>
          </div>
        </>
      );
    case 'setVariable':
      return (
        <div className="form-grid form-grid-2">
          <Field label="Variable name" hint={<>Reuse as <code>{`{{${step.name || 'name'}}}`}</code></>}>
            <input className="input mono" value={step.name} onChange={(e) => patch({ name: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })} placeholder="email" />
          </Field>
          <Field label="Value">
            <input className="input mono" value={step.value} onChange={(e) => patch({ value: e.target.value })} placeholder="qa+{{timestamp}}@example.com" />
          </Field>
        </div>
      );
    case 'screenshot':
      return (
        <div className="form-grid form-grid-2">
          <Field label="File name" hint="Saved into the run's artifacts folder">
            <input className="input mono" value={step.name ?? ''} onChange={(e) => patch({ name: e.target.value })} placeholder="dashboard" />
          </Field>
          <label className="checkbox-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
            <input type="checkbox" checked={Boolean(step.fullPage)} onChange={(e) => patch({ fullPage: e.target.checked })} /> Full page
          </label>
        </div>
      );
    case 'wait':
      return (
        <Field label="Wait duration (ms)" hint="Prefer waitFor / web-first assertions over fixed waits.">
          <input className="input" type="number" min={1} value={step.ms} onChange={(e) => patch({ ms: Math.max(1, Number(e.target.value) || 1) })} />
        </Field>
      );
    case 'subFlow':
      return (
        <Field label="Flow to run" hint="Flows are reusable tests (marked as flow) that run in the same browser session — e.g. login, checkout.">
          <select className="select" value={step.testId} onChange={(e) => patch({ testId: e.target.value })}>
            <option value="">Select a flow…</option>
            {flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </Field>
      );
    case 'apiRequest':
      return (
        <div className="form-grid">
          <div className="form-grid form-grid-3">
            <Field label="Method">
              <select className="select" value={step.method} onChange={(e) => patch({ method: e.target.value })}>
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
            <Field label="URL" hint="Uses the app's baseUrl and variables">
              <input className="input mono" value={step.url} onChange={(e) => patch({ url: e.target.value })} placeholder="{{baseUrl}}/api/health" />
            </Field>
            <Field label="Expected status" optional>
              <input className="input" type="number" value={step.expectStatus ?? ''} onChange={(e) => patch({ expectStatus: e.target.value ? Number(e.target.value) : undefined })} placeholder="200" />
            </Field>
          </div>
          <Field label="Request body" optional>
            <textarea className="textarea mono" value={step.body ?? ''} onChange={(e) => patch({ body: e.target.value || undefined })} placeholder='{"key":"value"}' rows={3} />
          </Field>
        </div>
      );
  }
}

function Field({ label, hint, optional, children }: { label: string; hint?: React.ReactNode; optional?: boolean; children: React.ReactNode }) {
  return (
    <div className="field">
      <label className="label">{label}{optional && <span className="optional">· optional</span>}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function StepCard({ step, index, total, expanded, onToggle, onChange, onMove, onDuplicate, onDelete, flows }: {
  step: Step; index: number; total: number; expanded: boolean; onToggle: () => void;
  onChange: (next: Step) => void; onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void; onDelete: () => void; flows: E2ETest[];
}) {
  const Icon = STEP_ICONS[step.type];
  const summary = summarizeStep(step);
  return (
    <div className={`step-card${expanded ? ' expanded' : ''}`}>
      <div className="step-head" onClick={onToggle}>
        <span className="step-index">{index + 1}</span>
        <span className="step-type-icon" data-type={step.type}><Icon size={15} /></span>
        <div className="step-head-main">
          <div className="step-head-title">
            <span>{STEP_LABELS[step.type]}</span>
            {step.description && <span className="muted" style={{ fontWeight: 400 }}>— {step.description}</span>}
          </div>
          <div className="step-head-sub">{summary || 'not configured yet'}</div>
        </div>
        <div className="step-head-actions" onClick={(e) => e.stopPropagation()}>
          <button className="btn-icon" disabled={index === 0} onClick={() => onMove(-1)} title="Move up"><ChevronUp size={15} /></button>
          <button className="btn-icon" disabled={index === total - 1} onClick={() => onMove(1)} title="Move down"><ChevronDown size={15} /></button>
          <button className="btn-icon" onClick={onDuplicate} title="Duplicate step"><Copy size={14} /></button>
          <button className="btn-icon danger" onClick={onDelete} title="Delete step"><Trash2 size={14} /></button>
          <button className="btn-icon" onClick={onToggle} title={expanded ? 'Collapse' : 'Expand'}>
            {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="step-body">
          <div className="form-grid form-grid-2">
            <Field label="Description" hint="Shown in reports and logs">
              <input className="input" value={step.description ?? ''} onChange={(e) => onChange({ ...step, description: e.target.value || undefined })} placeholder="What this step does" />
            </Field>
            <div className="form-grid form-grid-2">
              <Field label="Timeout (ms)" hint="Blank = app default">
                <input className="input" type="number" min={1} value={step.timeoutMs ?? ''} onChange={(e) => onChange({ ...step, timeoutMs: e.target.value ? Number(e.target.value) : undefined })} placeholder="15000" />
              </Field>
              <label className="checkbox-row" style={{ alignSelf: 'end', paddingBottom: 8 }} title="If this step fails, keep running the remaining steps">
                <input type="checkbox" checked={Boolean(step.continueOnError)} onChange={(e) => onChange({ ...step, continueOnError: e.target.checked || undefined })} /> Continue on error
              </label>
            </div>
          </div>
          <hr className="divider" style={{ margin: '2px 0' }} />
          <StepFields step={step} onChange={onChange} flows={flows} />
        </div>
      )}
    </div>
  );
}
