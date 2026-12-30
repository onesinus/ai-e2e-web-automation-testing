import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, CheckCircle2, Info, Loader2, Plus, X, XCircle, Clock, Ban, CircleSlash,
} from 'lucide-react';
import type { RunStatus } from '@shared/schema';

/* ---------------- Toasts ---------------- */
type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; message: string; kind: ToastKind }
const ToastCtx = createContext<(message: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const push = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++counter.current;
    setItems((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-stack">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.kind === 'success' ? <CheckCircle2 size={16} /> : t.kind === 'error' ? <XCircle size={16} /> : <Info size={16} />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------------- Modal ---------------- */
export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' modal-lg' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h3 className="modal-title">{title}</h3>
          <button className="modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmModal({ title, message, confirmLabel = 'Delete', onConfirm, onClose }: {
  title: string; message: ReactNode; confirmLabel?: string; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button>
      </>}
    >
      <div className="muted">{message}</div>
    </Modal>
  );
}

/* ---------------- Field ---------------- */
export function Field({ label, hint, optional, children }: { label: string; hint?: ReactNode; optional?: boolean; children: ReactNode }) {
  return (
    <div className="field">
      <label className="label">{label}{optional && <span className="optional">· optional</span>}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/* ---------------- Status badge ---------------- */
export function StatusBadge({ status, large }: { status: RunStatus | string; large?: boolean }) {
  const icons: Record<string, ReactNode> = {
    passed: <CheckCircle2 size={large ? 15 : 12} />,
    failed: <XCircle size={large ? 15 : 12} />,
    running: <Loader2 size={large ? 15 : 12} className="spin" />,
    queued: <Clock size={large ? 15 : 12} />,
    cancelled: <Ban size={large ? 15 : 12} />,
    error: <AlertTriangle size={large ? 15 : 12} />,
  };
  const labels: Record<string, string> = {
    passed: 'Passed', failed: 'Failed', running: 'Running', queued: 'Queued', cancelled: 'Cancelled', error: 'Error',
  };
  return (
    <span className={`badge badge-${status}`} style={large ? { fontSize: 13, padding: '4px 12px' } : undefined}>
      {icons[status] ?? <CircleSlash size={12} />}{labels[status] ?? status}
    </span>
  );
}

/* ---------------- Key/value editor ---------------- */
export function KeyValueEditor({ value, onChange, keyPlaceholder = 'name', valuePlaceholder = 'value', addLabel = 'Add entry' }: {
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  keyPlaceholder?: string; valuePlaceholder?: string; addLabel?: string;
}) {
  const entries = Object.entries(value);
  const renameKey = (oldKey: string, newKey: string, val: string) => {
    const next: Record<string, string> = {};
    for (const [k, v] of entries) {
      if (k === oldKey) { if (newKey) next[newKey] = val; }
      else next[k] = v;
    }
    onChange(next);
  };
  const setVal = (key: string, val: string) => onChange({ ...value, [key]: val });
  const add = () => {
    let i = 1; let k = `KEY_${i}`;
    while (k in value) { i++; k = `KEY_${i}`; }
    onChange({ ...value, [k]: '' });
  };
  const remove = (key: string) => { const next = { ...value }; delete next[key]; onChange(next); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {entries.map(([k, v], idx) => (
        <div className="var-row" key={idx}>
          <input className="input mono" defaultValue={k} placeholder={keyPlaceholder} onBlur={(e) => { if (e.target.value !== k) renameKey(k, e.target.value.trim(), v); }} />
          <input className="input mono" value={v} placeholder={valuePlaceholder} onChange={(e) => setVal(k, e.target.value)} />
          <button className="btn-icon danger" onClick={() => remove(k)} title="Remove"><X size={14} /></button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" style={{ width: 'fit-content' }} onClick={add}><Plus size={13} /> {addLabel}</button>
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} className="spin" />;
}

export function PageLoader() {
  return <div className="empty"><div className="empty-icon"><Loader2 size={22} className="spin" /></div><p>Loading…</p></div>;
}
