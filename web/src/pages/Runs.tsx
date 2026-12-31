import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowLeft, Camera, CheckCircle2, Clock, Download, ExternalLink, FileArchive, FileText, ListChecks,
  RefreshCw, RotateCcw, Sparkles, Square, Terminal, XCircle, AlertTriangle, Ban, Loader2, Info,
} from 'lucide-react';
import type { Application, E2ETest, Run, RunStatus, StepDetail } from '@shared/schema';
import { api, artifactUrl, formatDuration, formatTime, runReportUrl, runsReportUrl, timeAgo } from '../api';
import { ConfirmModal, PageLoader, StatusBadge, useToast } from '../components/ui';

const ACTIVE: RunStatus[] = ['queued', 'running'];

export function RunsPage({ navigate }: { navigate: (path: string) => void }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'passed' | 'failed' | 'active'>('all');
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try { setRuns(await api.listRuns({ limit: 100 })); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const hasActive = runs?.some((r) => ACTIVE.includes(r.status));
    const t = setInterval(load, hasActive ? 1500 : 5000);
    return () => clearInterval(t);
  }, [runs, load]);

  const filtered = useMemo(() => {
    if (!runs) return [];
    if (filter === 'active') return runs.filter((r) => ACTIVE.includes(r.status));
    if (filter === 'passed') return runs.filter((r) => r.status === 'passed');
    if (filter === 'failed') return runs.filter((r) => r.status === 'failed' || r.status === 'error');
    return runs;
  }, [runs, filter]);

  const stats = useMemo(() => {
    const finished = (runs ?? []).filter((r) => ['passed', 'failed', 'error'].includes(r.status));
    const passed = finished.filter((r) => r.status === 'passed').length;
    return {
      total: runs?.length ?? 0,
      passed,
      failed: finished.length - passed,
      rate: finished.length ? Math.round((passed / finished.length) * 100) : null,
      active: (runs ?? []).filter((r) => ACTIVE.includes(r.status)).length,
    };
  }, [runs]);

  if (!runs && !error) return <PageLoader />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title"><Activity size={22} /> Runs</h1>
          <div className="page-sub">Every execution is recorded with step timings, logs, screenshots and a Playwright trace on failure.</div>
        </div>
        <div className="header-actions">
          <a className="btn" href={runsReportUrl(filter)} download title={`Download a PDF report of the ${filter === 'all' ? 'all' : filter} runs`}><FileText size={14} /> Download report</a>
          <button className="btn" onClick={load}><RefreshCw size={14} /> Refresh</button>
          <button className="btn btn-primary" onClick={() => navigate('/tests')}><ListChecks size={15} /> Go to tests</button>
        </div>
      </div>

      {error && <div className="info-box amber"><AlertTriangle size={15} /> {error}</div>}

      <div className="stat-grid">
        <div className="card stat"><span className="stat-label"><Activity size={13} /> Recent runs</span><span className="stat-value">{stats.total}</span></div>
        <div className="card stat green"><span className="stat-label"><CheckCircle2 size={13} /> Passed</span><span className="stat-value">{stats.passed}</span></div>
        <div className="card stat red"><span className="stat-label"><XCircle size={13} /> Failed</span><span className="stat-value">{stats.failed}</span></div>
        <div className="card stat amber"><span className="stat-label"><Clock size={13} /> Pass rate</span><span className="stat-value">{stats.rate == null ? '—' : `${stats.rate}%`}</span></div>
      </div>

      <div className="toolbar">
        <div className="chip-row">
          {([['all', 'All'], ['passed', 'Passed'], ['failed', 'Failed'], ['active', `Active${stats.active ? ` (${stats.active})` : ''}`]] as const).map(([key, label]) => (
            <button key={key} className={`chip${filter === key ? ' active' : ''}`} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="card">
        {filtered.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><Activity size={22} /></div>
            <h3>{runs?.length ? 'No runs match this filter' : 'No runs yet'}</h3>
            <p>{runs?.length ? 'Try another filter.' : 'Open a test and press Run to execute it in a real browser.'}</p>
            {!runs?.length && <button className="btn btn-primary" onClick={() => navigate('/tests')}><ListChecks size={15} /> Open tests</button>}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Status</th><th>Test</th><th>Application</th><th>Duration</th><th>Started</th><th></th></tr>
              </thead>
              <tbody>
                {filtered.map((run) => (
                  <tr key={run.id} className="clickable" onClick={() => navigate(`/runs/${run.id}`)}>
                    <td><StatusBadge status={run.status} /></td>
                    <td>
                      <div className="cell-main row" style={{ gap: 6 }}>
                        {run.testName}
                        {run.testSnapshot?.mode === 'ai' && <span className="badge badge-purple"><Sparkles size={10} /> AI</span>}
                      </div>
                      {run.error && run.status !== 'passed' && <div className="cell-sub truncate" style={{ maxWidth: 420 }}>{run.error}</div>}
                    </td>
                    <td className="muted">{run.applicationName}</td>
                    <td className="mono muted">{formatDuration(run.durationMs)}</td>
                    <td className="muted" title={formatTime(run.startedAt)}>{timeAgo(run.startedAt ?? run.finishedAt)}</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-faint)' }}>›</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function RunDetailPage({ id, navigate }: { id: string; navigate: (path: string) => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const r = await api.getRun(id);
        if (!stopped) { setRun(r); setNotFound(false); }
      } catch { if (!stopped) setNotFound(true); }
    };
    load();
    const t = setInterval(() => { if (!stopped) load(); }, 1200);
    return () => { stopped = true; clearInterval(t); };
  }, [id]);

  if (notFound) return (
    <div className="page"><div className="empty"><div className="empty-icon"><AlertTriangle size={22} /></div><h3>Run not found</h3><button className="btn" onClick={() => navigate('/runs')}><ArrowLeft size={14} /> Back to runs</button></div></div>
  );
  if (!run) return <PageLoader />;

  const active = ACTIVE.includes(run.status);
  const trace = run.artifacts.find((a) => a.endsWith('.zip'));
  const images = run.artifacts.filter((a) => a.endsWith('.png'));

  const rerun = async (overrides?: Partial<E2ETest>) => {
    setBusy(true);
    try {
      const next = await api.startRun(run.testId, overrides);
      navigate(`/runs/${next.id}`);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };

  const openTrace = async () => {
    try { await api.openTrace(run.id); toast('Playwright Trace Viewer is opening…', 'success'); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const cancelled = run.status === 'cancelled';
  const isAi = run.testSnapshot?.mode === 'ai';
  const isDetailed = run.testSnapshot?.detailedReport === true || run.stepResults.some((s) => Boolean(s.details));
  const bannerIcon = run.status === 'passed' ? <CheckCircle2 size={22} />
    : run.status === 'failed' ? <XCircle size={22} />
    : run.status === 'error' ? <AlertTriangle size={22} />
    : run.status === 'cancelled' ? <Ban size={22} />
    : <Loader2 size={22} className="spin" />;
  const bannerTitle = run.status === 'passed' ? (isAi ? 'AI test passed' : 'Test passed')
    : run.status === 'failed' ? (isAi ? 'AI test failed' : 'Test failed')
    : run.status === 'error' ? 'Run error'
    : run.status === 'cancelled' ? 'Run cancelled'
    : run.status === 'running' ? (cancelled ? 'Stopping…' : isAi ? 'AI is driving the browser…' : 'Running test…')
    : 'Queued — waiting for an available worker';

  return (
    <div className="page">
      <button className="back-link mb-12" onClick={() => navigate('/runs')}><ArrowLeft size={14} /> All runs</button>

      <div className={`run-banner ${run.status}`}>
        <div className="run-banner-icon">{bannerIcon}</div>
        <div className="run-banner-main">
          <div className="run-banner-title">{bannerTitle}</div>
          <div className="run-banner-sub">
            <span style={{ color: 'var(--text)', fontWeight: 550 }}>{run.testName}</span>
            <span>·</span><span>{run.applicationName}</span>
            <span>·</span><span>v{run.testVersion}</span>
            {run.durationMs > 0 && <><span>·</span><span className="mono">{formatDuration(run.durationMs)}</span></>}
            <span>·</span><span title={formatTime(run.startedAt)}>{formatTime(run.startedAt)}</span>
          </div>
        </div>
        <div className="header-actions">
          {active ? (
            <button className="btn btn-danger" onClick={() => setConfirmCancel(true)}><Square size={13} /> Cancel run</button>
          ) : (
            <>
              <button className="btn" onClick={() => rerun()} disabled={busy}><RotateCcw size={14} /> Run again</button>
              <button className="btn" onClick={() => rerun({ detailedReport: true })} disabled={busy} title="Run again and capture a screenshot plus observed values after every step/action"><Camera size={14} /> Run with details</button>
            </>
          )}
          {trace && <button className="btn" onClick={openTrace}><ExternalLink size={14} /> Open trace viewer</button>}
          {trace && <a className="btn" href={artifactUrl(run.id, trace)} download><Download size={14} /> Trace</a>}
          <a className="btn" href={runReportUrl(run.id)} download title="Download a shareable PDF report of this run"><FileText size={14} /> Download PDF report</a>
        </div>
      </div>

      {run.error && !active && <div className="run-error-box">{run.error}</div>}

      <div className="editor-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div className="card">
            <div className="section-head" style={{ padding: '14px 16px 0' }}>
              <h2>{isAi ? <Sparkles size={16} /> : <ListChecks size={16} />} {isAi ? 'Agent actions' : 'Steps'} <span className="faint" style={{ fontWeight: 400 }}>({run.stepResults.length}{isAi && run.testSnapshot?.maxSteps ? ` / max ${run.testSnapshot.maxSteps}` : ''})</span></h2>
            </div>
            {run.stepResults.length === 0 ? (
              <div className="empty" style={{ padding: '36px 20px' }}>
                {active ? <><Loader2 size={20} className="spin" /><p style={{ marginTop: 8 }}>{run.status === 'queued' ? 'Queued — the run will start shortly.' : isAi ? 'The AI is reading the page and deciding the first action…' : 'Executing the first step…'}</p></> : <p>No step results were recorded.</p>}
              </div>
            ) : (
              <div style={{ marginTop: 8 }}>
                {run.stepResults.map((s, i) => (
                  <div className="run-step" key={`${s.stepId}-${i}`}>
                    <span className={`run-step-icon ${s.status}`}>
                      {s.status === 'passed' ? <CheckCircle2 size={17} /> : s.status === 'failed' ? <XCircle size={17} /> : <Ban size={17} />}
                    </span>
                    <div className="run-step-main">
                      <div className="run-step-title"><span>{i + 1}. {s.description || s.type}</span></div>
                      {s.error && <div className="run-step-error">{s.error}</div>}
                      {s.details && <StepDetails details={s.details} />}
                      {s.screenshot && (
                        <img className="run-step-shot" src={artifactUrl(run.id, s.screenshot)} alt="Step screenshot" onClick={() => setLightbox(artifactUrl(run.id, s.screenshot!))} />
                      )}
                    </div>
                    <span className="run-step-dur">{formatDuration(s.durationMs)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="section-head" style={{ padding: '14px 16px 0' }}>
              <h2><Terminal size={16} /> Logs</h2>
              <span className="small faint">{run.logs.length} lines</span>
            </div>
            <div style={{ padding: '12px 16px 16px' }}>
              <div className="log-panel">
                {run.logs.length === 0 ? <span className="faint">No logs yet…</span> : run.logs.map((line, i) => (
                  <div key={i} className={`log-line${line.trimStart().startsWith('✗') ? ' err' : line.trimStart().startsWith('✓') ? ' ok' : ''}`}>{line}</div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad">
            <h3 className="card-title"><Camera size={15} /> Artifacts</h3>
            {images.length === 0 && !trace ? (
              <p className="card-sub">Screenshots added with the Screenshot step, failure screenshots, and traces on failure appear here.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {images.length > 0 && (
                  <div className="artifact-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
                    {images.map((file) => (
                      <div className="artifact-thumb" key={file} onClick={() => setLightbox(artifactUrl(run.id, file))}>
                        <img src={artifactUrl(run.id, file)} alt={file} />
                        <div className="cap">{file}</div>
                      </div>
                    ))}
                  </div>
                )}
                {trace && (
                  <div className="secret-row">
                    <FileArchive size={16} color="#a5b4fc" />
                    <div className="grow"><div className="key">trace.zip</div><div className="small faint">Full timeline, DOM snapshots & network</div></div>
                    <button className="btn btn-sm" onClick={openTrace}><ExternalLink size={12} /> Open</button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 className="card-title"><Info size={15} /> Run details</h3>
            <div className="kv"><span className="k">Run ID</span><span className="mono small">{run.id.slice(0, 8)}</span></div>
            <div className="kv"><span className="k">Mode</span><span>{isAi ? 'AI prompt — dynamic' : 'Manual steps'}</span></div>
            <div className="kv"><span className="k">Trigger</span><span>{run.trigger}</span></div>
            <div className="kv"><span className="k">Started</span><span className="small">{formatTime(run.startedAt)}</span></div>
            <div className="kv"><span className="k">Finished</span><span className="small">{formatTime(run.finishedAt)}</span></div>
            <div className="kv"><span className="k">Duration</span><span className="mono small">{formatDuration(run.durationMs)}</span></div>
            <div className="kv"><span className="k">Test version</span><span className="mono small">v{run.testVersion}</span></div>
            <div className="kv"><span className="k">Detailed evidence</span><span>{isDetailed ? <span className="badge badge-passed"><CheckCircle2 size={10} /> captured</span> : <span className="faint small">off</span>}</span></div>
            <hr className="divider" style={{ margin: '4px 0' }} />
            <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/tests/${run.testId}`)}>Open test definition →</button>
          </div>
        </div>
      </div>

      {lightbox && <div className="lightbox" onClick={() => setLightbox(null)}><img src={lightbox} alt="Screenshot preview" /></div>}
      {confirmCancel && (
        <ConfirmModal
          title="Cancel run?"
          message="The browser process will be terminated immediately. Partial logs are kept."
          confirmLabel="Cancel run"
          onConfirm={async () => { try { setRun(await api.cancelRun(run.id)); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } }}
          onClose={() => setConfirmCancel(false)}
        />
      )}
    </div>
  );
}

function StepDetails({ details }: { details: StepDetail }) {
  const dataEntries = Object.entries(details.data ?? {}).filter(([, v]) => v !== '');
  const hasChecks = Boolean(details.checks?.length);
  return (
    <div className="step-details">
      {(details.url || details.title) && (
        <div className="step-detail-line">
          <span className="k">Page</span>
          <span>{details.title || '(no title)'} {details.url && <span className="mono faint">{details.url}</span>}</span>
        </div>
      )}
      {details.expected && !hasChecks && (
        <div className="step-detail-line"><span className="k">Expected</span><span className="mono">{details.expected}</span></div>
      )}
      {details.observed && !hasChecks && (
        <div className="step-detail-line"><span className="k">Observed</span><span>{details.observed}</span></div>
      )}
      {hasChecks && (
        <table className="step-checks">
          <thead><tr><th>Check</th><th>Expected</th><th>Actual</th><th>Result</th></tr></thead>
          <tbody>
            {details.checks!.map((c, i) => (
              <tr key={i}>
                <td>{c.label}</td>
                <td className="mono">{c.expected ?? '—'}</td>
                <td className="mono">{c.actual ?? '—'}</td>
                <td>{c.passed === true ? <span className="badge badge-passed">pass</span> : c.passed === false ? <span className="badge badge-failed">fail</span> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {dataEntries.map(([k, v]) => (
        <div className="step-detail-line" key={k}>
          <span className="k">{k}</span>
          <span className="mono step-detail-value">{v}</span>
        </div>
      ))}
      {details.pageText && (
        <details className="step-page-text">
          <summary>Visible page text</summary>
          <pre>{details.pageText}</pre>
        </details>
      )}
    </div>
  );
}
