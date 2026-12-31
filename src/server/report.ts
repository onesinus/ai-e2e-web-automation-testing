import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Run, StepResult } from '../shared/schema.ts';
import { STEP_LABELS, summarizeStep } from '../shared/schema.ts';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_LOG_LINES = 500;

export type ReportView = 'all' | 'passed' | 'failed' | 'active';

const esc = (value: unknown): string => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function formatDuration(ms: number): string {
  if (!ms) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

const STATUS_LABEL: Record<string, string> = {
  passed: 'Passed',
  failed: 'Failed',
  error: 'Error',
  cancelled: 'Cancelled',
  running: 'Running',
  queued: 'Queued',
};

/** Read an artifact image from disk and return a data URI so the PDF is fully self-contained. */
function imageDataUri(artifactsDir: string, runId: string, file: string): string | null {
  if (!/^[a-zA-Z0-9_.-]+$/.test(runId) || !/^[a-zA-Z0-9_.-]+$/.test(file)) return null;
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png'
    : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
    : ext === '.webp' ? 'image/webp'
    : ext === '.gif' ? 'image/gif'
    : null;
  if (!mime) return null;
  const target = path.join(artifactsDir, runId, file);
  try {
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return null;
    if (fs.statSync(target).size > MAX_IMAGE_BYTES) return null;
    return `data:${mime};base64,${fs.readFileSync(target).toString('base64')}`;
  } catch {
    return null;
  }
}

const BASE_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: 'Segoe UI', 'Inter', system-ui, -apple-system, sans-serif;
    font-size: 10.5pt; line-height: 1.48; color: #1e293b; background: #ffffff;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .doc { max-width: 100%; }
  .header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
    border-bottom: 3px solid #6366f1; padding-bottom: 12px; margin-bottom: 18px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-mark { width: 32px; height: 32px; border-radius: 8px; background: linear-gradient(135deg, #6366f1, #8b5cf6);
    color: #fff; display: grid; place-items: center; font-weight: 700; font-size: 15px; }
  .brand-name { font-weight: 700; font-size: 14pt; letter-spacing: -0.01em; color: #0f172a; }
  .brand-sub { font-size: 8.5pt; color: #64748b; margin-top: -2px; }
  .header-meta { text-align: right; font-size: 8.5pt; color: #64748b; line-height: 1.55; }
  h1 { font-size: 18pt; margin: 0 0 4px; letter-spacing: -0.02em; color: #0f172a; }
  h2 { font-size: 11.5pt; margin: 20px 0 8px; color: #0f172a; display: flex; align-items: center; gap: 7px;
    border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; }
  h2 .count { font-weight: 400; color: #64748b; font-size: 9.5pt; }
  .page-title { margin-bottom: 14px; }
  .page-title .sub { color: #475569; font-size: 10pt; }
  .banner { display: flex; align-items: center; gap: 12px; border-radius: 10px; padding: 13px 16px;
    border: 1px solid #cbd5e1; margin-bottom: 14px; }
  .banner.passed { background: #ecfdf5; border-color: #6ee7b7; }
  .banner.failed, .banner.error { background: #fff1f2; border-color: #fda4af; }
  .banner.running, .banner.queued { background: #fffbeb; border-color: #fcd34d; }
  .banner.cancelled { background: #f8fafc; border-color: #cbd5e1; }
  .banner-icon { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center;
    font-weight: 700; font-size: 14pt; flex-shrink: 0; color: #fff; }
  .banner.passed .banner-icon { background: #10b981; }
  .banner.failed .banner-icon, .banner.error .banner-icon { background: #e11d48; }
  .banner.running .banner-icon, .banner.queued .banner-icon { background: #d97706; }
  .banner.cancelled .banner-icon { background: #64748b; }
  .banner-title { font-size: 13.5pt; font-weight: 700; color: #0f172a; }
  .banner-sub { font-size: 9.5pt; color: #475569; margin-top: 2px; }
  .banner-sub strong { color: #0f172a; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0; }
  .stat { border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 11px; background: #f8fafc; }
  .stat-label { font-size: 7.8pt; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; font-weight: 600; }
  .stat-value { font-size: 13pt; font-weight: 700; margin-top: 2px; color: #0f172a; }
  .stat-value.green { color: #047857; }
  .stat-value.red { color: #be123c; }
  .stat-value.amber { color: #b45309; }
  .stat-value.mono { font-family: 'Cascadia Code', Consolas, monospace; font-size: 10pt; }
  .kv-table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  .kv-table td { padding: 4px 8px; border-bottom: 1px solid #f1f5f9; font-size: 9.5pt; vertical-align: top; }
  .kv-table td.k { width: 26%; color: #64748b; font-weight: 600; }
  .mono { font-family: 'Cascadia Code', Consolas, monospace; font-size: 9pt; }
  .badge { display: inline-block; padding: 1px 7px; border-radius: 10px; font-size: 8pt; font-weight: 700;
    text-transform: uppercase; letter-spacing: 0.04em; }
  .badge.passed { background: #d1fae5; color: #047857; }
  .badge.failed, .badge.error { background: #ffe4e6; color: #be123c; }
  .badge.cancelled { background: #e2e8f0; color: #475569; }
  .badge.running, .badge.queued { background: #fef3c7; color: #b45309; }
  .badge.mode { background: #e0e7ff; color: #4338ca; }
  .badge.mode.ai { background: #ede9fe; color: #6d28d9; }
  .error-box { border: 1px solid #fda4af; background: #fff1f2; color: #9f1239; border-radius: 8px;
    padding: 10px 12px; font-size: 9.5pt; white-space: pre-wrap; word-break: break-word; margin: 10px 0; }
  .prompt-box { border: 1px solid #ddd6fe; background: #f5f3ff; border-radius: 8px; padding: 10px 12px;
    font-size: 10pt; white-space: pre-wrap; word-break: break-word; }
  table.data { width: 100%; border-collapse: collapse; margin-top: 4px; }
  table.data th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em;
    color: #64748b; border-bottom: 2px solid #e2e8f0; padding: 6px 7px; }
  table.data td { padding: 6px 7px; border-bottom: 1px solid #f1f5f9; font-size: 9.3pt; vertical-align: top; }
  table.data tr { page-break-inside: avoid; }
  .step-row { page-break-inside: avoid; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 11px; margin-bottom: 6px; }
  .step-head { display: flex; align-items: baseline; gap: 8px; }
  .step-num { font-weight: 700; color: #475569; }
  .step-desc { flex: 1; font-weight: 600; color: #0f172a; }
  .step-dur { color: #64748b; font-size: 8.8pt; font-family: 'Cascadia Code', Consolas, monospace; }
  .step-error { color: #be123c; font-size: 9pt; margin-top: 4px; white-space: pre-wrap; word-break: break-word; }
  .detail { margin-top: 7px; border-top: 1px dashed #e2e8f0; padding-top: 6px; font-size: 9pt; }
  .detail-line { margin: 2px 0; word-break: break-word; }
  .detail-line .k { color: #64748b; font-weight: 600; }
  .detail-mono { font-family: 'Cascadia Code', Consolas, monospace; font-size: 8.4pt; }
  .detail-text { font-family: 'Cascadia Code', Consolas, monospace; font-size: 8.2pt; background: #f8fafc;
    border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; margin-top: 3px;
    white-space: pre-wrap; word-break: break-word; }
  table.checks { width: 100%; border-collapse: collapse; margin-top: 5px; }
  table.checks th { text-align: left; font-size: 7.6pt; text-transform: uppercase; letter-spacing: 0.04em;
    color: #64748b; border-bottom: 1px solid #e2e8f0; padding: 4px 5px; }
  table.checks td { padding: 4px 5px; border-bottom: 1px solid #f1f5f9; font-size: 8.6pt; vertical-align: top;
    word-break: break-word; }
  .shot { display: block; max-width: 100%; max-height: 300px; margin-top: 7px; border: 1px solid #cbd5e1;
    border-radius: 6px; object-fit: contain; }
  .gallery { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .shot-card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px; page-break-inside: avoid; }
  .shot-card img { display: block; width: 100%; max-height: 240px; object-fit: contain; border-radius: 4px; }
  .shot-card .cap { font-size: 8pt; color: #64748b; margin-top: 4px; font-family: 'Cascadia Code', Consolas, monospace; }
  .log-panel { background: #0f172a; color: #e2e8f0; border-radius: 8px; padding: 10px 12px;
    font-family: 'Cascadia Code', Consolas, monospace; font-size: 8pt; line-height: 1.45;
    white-space: pre-wrap; word-break: break-word; }
  .log-line.err { color: #fda4af; }
  .log-line.ok { color: #6ee7b7; }
  .muted { color: #64748b; }
  .small { font-size: 9pt; }
  .empty { color: #64748b; font-size: 9.5pt; font-style: italic; padding: 6px 0; }
  .footer { margin-top: 22px; padding-top: 9px; border-top: 1px solid #e2e8f0; font-size: 8pt; color: #94a3b8;
    display: flex; justify-content: space-between; }
  .avoid-break { page-break-inside: avoid; }
`;

function headerHtml(subtitle: string, generatedAt: string): string {
  return `
    <div class="header">
      <div class="brand">
        <div class="brand-mark">E2E</div>
        <div>
          <div class="brand-name">E2E Tester</div>
          <div class="brand-sub">${esc(subtitle)}</div>
        </div>
      </div>
      <div class="header-meta">
        <div>Generated ${esc(generatedAt)}</div>
        <div>Local automation workbench</div>
      </div>
    </div>
  `;
}

function footerHtml(): string {
  return `<div class="footer"><span>AI E2E Web Automation Testing</span><span>Local-first · generated on demand</span></div>`;
}

function statusIcon(status: string): string {
  if (status === 'passed') return '✓';
  if (status === 'failed' || status === 'error') return '✕';
  if (status === 'cancelled') return '−';
  return '…';
}

function testDefinitionHtml(run: Run): string {
  const test = run.testSnapshot;
  if (!test) return '<p class="empty">No test definition snapshot was stored for this run.</p>';
  if (test.mode === 'ai') {
    return `
      <p class="small muted" style="margin:0 0 6px">Plain-English goal sent to the LLM (max ${esc(test.maxSteps)} actions, timeout ${esc(formatDuration(test.timeoutMs))}, ${esc(test.retries)} retries).</p>
      <div class="prompt-box">${esc(test.prompt)}</div>
    `;
  }
  if (!test.steps.length) return '<p class="empty">This manual test has no steps.</p>';
  const rows = test.steps.map((step, i) => `
    <tr>
      <td class="mono muted" style="width:26px">${i + 1}</td>
      <td style="width:110px"><strong>${esc(STEP_LABELS[step.type] ?? step.type)}</strong></td>
      <td class="mono">${esc(summarizeStep(step))}</td>
      <td>${esc(step.description ?? '')}</td>
    </tr>
  `).join('');
  return `
    <table class="data">
      <thead><tr><th>#</th><th>Step</th><th>Configuration</th><th>Description</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function stepDetailHtml(step: StepResult): string {
  const d = step.details;
  if (!d) return '';
  const parts: string[] = [];
  if (d.url || d.title) {
    parts.push(`<div class="detail-line"><span class="k">Page:</span> ${esc(d.title || '(no title)')} · <span class="detail-mono">${esc(d.url || '')}</span></div>`);
  }
  if (d.expected && !d.checks?.length) {
    parts.push(`<div class="detail-line"><span class="k">Expected:</span> ${esc(d.expected)}</div>`);
  }
  if (d.observed) {
    parts.push(`<div class="detail-line"><span class="k">Observed:</span> ${esc(d.observed)}</div>`);
  }
  if (d.checks?.length) {
    const rows = d.checks.map((c) => `
      <tr>
        <td>${esc(c.label)}</td>
        <td class="detail-mono">${esc(c.expected ?? '—')}</td>
        <td class="detail-mono">${esc(c.actual ?? '—')}</td>
        <td>${c.passed === true ? '<span class="badge passed">pass</span>' : c.passed === false ? '<span class="badge failed">fail</span>' : '—'}</td>
      </tr>`).join('');
    parts.push(`<table class="checks"><thead><tr><th>Check</th><th>Expected</th><th>Actual</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>`);
  }
  const dataEntries = Object.entries(d.data ?? {}).filter(([, v]) => v !== '');
  if (dataEntries.length) {
    parts.push(dataEntries.map(([k, v]) => `<div class="detail-line"><span class="k">${esc(k)}:</span> <span class="detail-mono">${esc(v)}</span></div>`).join(''));
  }
  if (d.pageText) {
    parts.push(`<div class="detail-line"><span class="k">Visible page text:</span></div><div class="detail-text">${esc(d.pageText)}</div>`);
  }
  return parts.length ? `<div class="detail">${parts.join('')}</div>` : '';
}

export function buildRunReportHtml(run: Run, artifactsDir: string): string {
  const generatedAt = formatTime(new Date().toISOString());
  const isAi = run.testSnapshot?.mode === 'ai';
  const totalSteps = run.stepResults.length;
  const passedSteps = run.stepResults.filter((s) => s.status === 'passed').length;
  const failedSteps = run.stepResults.filter((s) => s.status === 'failed').length;
  const skippedSteps = run.stepResults.filter((s) => s.status === 'skipped').length;
  const images = run.artifacts.filter((a) => /\.(png|jpe?g|webp|gif)$/i.test(a));
  const trace = run.artifacts.find((a) => a.endsWith('.zip'));
  const statusLabel = STATUS_LABEL[run.status] ?? run.status;

  const stepHtml = totalSteps === 0
    ? '<p class="empty">No step results were recorded.</p>'
    : run.stepResults.map((step, i) => {
      const shot = step.screenshot ? imageDataUri(artifactsDir, run.id, step.screenshot) : null;
      return `
        <div class="step-row">
          <div class="step-head">
            <span class="step-num">${i + 1}.</span>
            <span class="badge ${esc(step.status)}">${esc(step.status)}</span>
            <span class="step-desc">${esc(step.description || step.type)}</span>
            <span class="step-dur">${esc(formatDuration(step.durationMs))}</span>
          </div>
          ${step.error ? `<div class="step-error">${esc(step.error)}</div>` : ''}
          ${stepDetailHtml(step)}
          ${shot ? `<img class="shot" src="${shot}" alt="Step ${i + 1} screenshot" />` : ''}
        </div>
      `;
    }).join('');

  const galleryHtml = images.length === 0
    ? `<p class="empty">${trace ? 'No screenshots saved. A Playwright trace is available from the run detail page.' : 'No screenshots or traces were saved for this run.'}</p>`
    : `<div class="gallery">${images.map((file) => {
      const uri = imageDataUri(artifactsDir, run.id, file);
      if (!uri) return '';
      return `<div class="shot-card"><img src="${uri}" alt="${esc(file)}" /><div class="cap">${esc(file)}</div></div>`;
    }).join('')}</div>`;

  const logLines = run.logs.slice(0, MAX_LOG_LINES);
  const truncatedLogs = run.logs.length > MAX_LOG_LINES;
  const logsHtml = logLines.length === 0
    ? '<p class="empty">No logs were recorded.</p>'
    : `<div class="log-panel">${logLines.map((line) => {
      const cls = line.trimStart().startsWith('✗') ? 'log-line err'
        : line.trimStart().startsWith('✓') ? 'log-line ok' : 'log-line';
      return `<div class="${cls}">${esc(line)}</div>`;
    }).join('')}${truncatedLogs ? `<div class="muted">… ${run.logs.length - MAX_LOG_LINES} more lines not shown</div>` : ''}</div>`;

  return `<!doctype html>
  <html lang="en"><head><meta charset="utf-8" /><title>E2E Report — ${esc(run.testName)}</title>
  <style>${BASE_CSS}</style></head>
  <body><div class="doc">
    ${headerHtml('Run report', generatedAt)}
    <div class="banner ${esc(run.status)}">
      <div class="banner-icon">${statusIcon(run.status)}</div>
      <div>
        <div class="banner-title">${isAi ? 'AI test' : 'Test'} ${esc(statusLabel.toLowerCase())}</div>
        <div class="banner-sub">
          <strong>${esc(run.testName)}</strong> · ${esc(run.applicationName)} · v${esc(run.testVersion)}
          ${run.durationMs > 0 ? ` · ${esc(formatDuration(run.durationMs))}` : ''}
        </div>
      </div>
    </div>

    <div class="grid">
      <div class="stat"><div class="stat-label">Status</div><div class="stat-value ${run.status === 'passed' ? 'green' : ['failed', 'error'].includes(run.status) ? 'red' : 'amber'}">${esc(statusLabel)}</div></div>
      <div class="stat"><div class="stat-label">${isAi ? 'Agent actions' : 'Steps'}</div><div class="stat-value">${passedSteps}/${totalSteps} passed</div></div>
      <div class="stat"><div class="stat-label">Duration</div><div class="stat-value mono">${esc(formatDuration(run.durationMs))}</div></div>
      <div class="stat"><div class="stat-label">Attempt</div><div class="stat-value">#${esc(run.attempt)}</div></div>
    </div>

    ${run.error && !['running', 'queued'].includes(run.status) ? `<div class="error-box">${esc(run.error)}</div>` : ''}

    <h2>Run details</h2>
    <table class="kv-table">
      <tr><td class="k">Run ID</td><td class="mono">${esc(run.id)}</td><td class="k">Mode</td><td><span class="badge mode ${isAi ? 'ai' : ''}">${isAi ? 'AI prompt — dynamic' : 'Manual steps'}</span></td></tr>
      <tr><td class="k">Application</td><td>${esc(run.applicationName)}</td><td class="k">Trigger</td><td>${esc(run.trigger)}</td></tr>
      <tr><td class="k">Started</td><td>${esc(formatTime(run.startedAt))}</td><td class="k">Finished</td><td>${esc(formatTime(run.finishedAt))}</td></tr>
      <tr><td class="k">Test version</td><td class="mono">v${esc(run.testVersion)}</td><td class="k">Step results</td><td>${passedSteps} passed · ${failedSteps} failed · ${skippedSteps} skipped</td></tr>
      <tr><td class="k">Detailed evidence</td><td colspan="3">${run.testSnapshot?.detailedReport || run.stepResults.some((s) => s.details) ? 'On — per-step screenshots and observed values captured' : 'Off — enable Detailed report on the test (or run with details)'}</td></tr>
      ${run.testSnapshot?.description ? `<tr><td class="k">Test description</td><td colspan="3">${esc(run.testSnapshot.description)}</td></tr>` : ''}
      ${trace ? `<tr><td class="k">Trace</td><td colspan="3" class="mono">${esc(trace)} (open in Playwright Trace Viewer from the app)</td></tr>` : ''}
    </table>

    ${run.testSnapshot ? `<h2>Test definition</h2>${testDefinitionHtml(run)}` : ''}

    <h2>${isAi ? 'Agent actions' : 'Step results'} <span class="count">(${totalSteps}${isAi && run.testSnapshot?.maxSteps ? ` / max ${run.testSnapshot.maxSteps}` : ''})</span></h2>
    ${stepHtml}

    <h2>Screenshots <span class="count">(${images.length})</span></h2>
    ${galleryHtml}

    <h2>Logs <span class="count">(${run.logs.length} lines)</span></h2>
    ${logsHtml}

    ${footerHtml()}
  </div></body></html>`;
}

export function buildRunsReportHtml(runs: Run[], view: ReportView, generatedAt: string): string {
  const finished = runs.filter((r) => ['passed', 'failed', 'error'].includes(r.status));
  const passed = finished.filter((r) => r.status === 'passed').length;
  const failed = finished.filter((r) => r.status === 'failed' || r.status === 'error').length;
  const active = runs.filter((r) => r.status === 'running' || r.status === 'queued').length;
  const passRate = finished.length ? Math.round((passed / finished.length) * 100) : null;
  const scopeLabel = view === 'all' ? 'All runs'
    : view === 'passed' ? 'Passed runs'
    : view === 'failed' ? 'Failed runs'
    : 'Active runs';

  const rowsHtml = runs.length === 0
    ? '<tr><td colspan="7" class="empty">No runs match this report filter.</td></tr>'
    : runs.map((run) => {
      const isAi = run.testSnapshot?.mode === 'ai';
      return `
        <tr>
          <td><span class="badge ${esc(run.status)}">${esc(STATUS_LABEL[run.status] ?? run.status)}</span></td>
          <td>
            <strong>${esc(run.testName)}</strong>${isAi ? ' <span class="badge mode ai">AI</span>' : ''}
            <div class="small muted">Run ${esc(run.id.slice(0, 8))}${run.attempt > 1 ? ` · attempt #${esc(run.attempt)}` : ''} · v${esc(run.testVersion)}</div>
            ${run.error && run.status !== 'passed' ? `<div class="step-error">${esc(run.error.slice(0, 400))}${run.error.length > 400 ? '…' : ''}</div>` : ''}
          </td>
          <td>${esc(run.applicationName)}</td>
          <td class="mono">${esc(formatDuration(run.durationMs))}</td>
          <td>${esc(formatTime(run.startedAt ?? run.finishedAt))}</td>
          <td class="mono">${run.stepResults.length ? `${run.stepResults.filter((s) => s.status === 'passed').length}/${run.stepResults.length}` : '—'}</td>
          <td>${esc(run.trigger)}</td>
        </tr>
      `;
    }).join('');

  return `<!doctype html>
  <html lang="en"><head><meta charset="utf-8" /><title>E2E Run History Report</title>
  <style>${BASE_CSS}</style></head>
  <body><div class="doc">
    ${headerHtml('Run history report', generatedAt)}
    <div class="page-title">
      <h1>E2E Test Run Report</h1>
      <div class="sub">${esc(scopeLabel)} · ${runs.length} run${runs.length === 1 ? '' : 's'} included</div>
    </div>

    <div class="grid">
      <div class="stat"><div class="stat-label">Runs</div><div class="stat-value">${runs.length}</div></div>
      <div class="stat"><div class="stat-label">Passed</div><div class="stat-value green">${passed}</div></div>
      <div class="stat"><div class="stat-label">Failed / error</div><div class="stat-value red">${failed}</div></div>
      <div class="stat"><div class="stat-label">Pass rate</div><div class="stat-value amber">${passRate == null ? '—' : `${passRate}%`}</div></div>
    </div>
    ${active > 0 ? `<p class="small muted" style="margin:4px 0 0">${active} run${active === 1 ? ' is' : 's are'} still queued or running and ${active === 1 ? 'is' : 'are'} not counted in the pass rate.</p>` : ''}

    <h2>Runs <span class="count">(${runs.length})</span></h2>
    <table class="data">
      <thead><tr><th>Status</th><th>Test</th><th>Application</th><th>Duration</th><th>Started</th><th>Steps</th><th>Trigger</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    ${footerHtml()}
  </div></body></html>`;
}

/** Render a self-contained HTML document to an A4 PDF using the bundled Playwright Chromium. */
export async function renderHtmlToPdf(html: string): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
    await page.evaluate(async () => { await document.fonts.ready; });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '14mm', right: '12mm', bottom: '14mm', left: '12mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export function reportFilename(name: string, suffix: string): string {
  const safe = name.trim().replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'report';
  return `${safe}-${suffix}.pdf`;
}
