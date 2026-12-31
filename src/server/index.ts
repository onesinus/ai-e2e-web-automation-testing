import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { z } from 'zod';
import type { SQLInputValue } from 'node:sqlite';
import {
  ARTIFACTS_DIR, DB_PATH, db, getSetting, rowToApplication, rowToAuthProfile, rowToRun, rowToTest, setSetting,
} from './db.ts';
import { decrypt, encrypt } from './vault.ts';
import { cancelRun, enqueueRun, pump, recoverInterruptedRuns } from '../scheduler.ts';
import { LocatorSchema, StepSchema, type E2ETest } from '../shared/schema.ts';
import { chatCompletion, validateLlmConfig, type LlmConfig } from '../engine/llm.ts';
import { buildRunReportHtml, buildRunsReportHtml, renderHtmlToPdf, reportFilename, type ReportView } from './report.ts';

const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024 });
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

type Row = Record<string, unknown>;
const rows = (sql: string, ...params: SQLInputValue[]): Row[] => db.prepare(sql).all(...params) as Row[];
const row = (sql: string, ...params: SQLInputValue[]): Row | undefined => db.prepare(sql).get(...params) as Row | undefined;
const exec = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);
const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

function updateRow(table: string, id: string, columns: Record<string, string>, body: Record<string, unknown>) {
  const sets: string[] = [];
  const values: SQLInputValue[] = [];
  for (const [key, col] of Object.entries(columns)) {
    if (key in body) {
      sets.push(`${col} = ?`);
      let val = body[key];
      if (typeof val === 'boolean') val = val ? 1 : 0;
      else if (val !== null && typeof val === 'object') val = JSON.stringify(val);
      values.push(val as SQLInputValue);
    }
  }
  if (!sets.length) return;
  sets.push('updated_at = ?');
  values.push(now(), id);
  exec(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, ...values);
}

const APP_COLUMNS: Record<string, string> = {
  name: 'name', baseUrl: 'base_url', browser: 'browser', headless: 'headless',
  viewportWidth: 'viewport_w', viewportHeight: 'viewport_h',
  defaultTimeoutMs: 'default_timeout', ignoreHTTPSErrors: 'ignore_https_errors',
  authProfileId: 'auth_profile_id', setupTestId: 'setup_test_id', env: 'env_json',
};

const AUTH_COLUMNS: Record<string, string> = {
  name: 'name', type: 'type', username: 'username', formUsername: 'form_username',
  loginUrl: 'login_url', userField: 'user_field', passField: 'pass_field',
  successUrlPattern: 'success_url_pattern',
};

const TEST_COLUMNS: Record<string, string> = {
  name: 'name', description: 'description', applicationId: 'application_id',
  mode: 'mode', prompt: 'prompt', maxSteps: 'max_steps',
  steps: 'steps_json', variables: 'variables_json', timeoutMs: 'timeout_ms',
  retries: 'retries', tags: 'tags_json', isFlow: 'is_flow', detailedReport: 'detailed_report',
};

/** Build the LLM config from saved settings; an optional API key override is used by the connection test. */
function savedLlmConfig(apiKeyOverride?: string): LlmConfig {
  let apiKey = apiKeyOverride?.trim() ?? '';
  const stored = getSetting('llmApiKey', '');
  if (!apiKey && stored) {
    try { apiKey = decrypt(stored); } catch { /* key cannot be decrypted on this machine — treat as missing */ }
  }
  return {
    provider: getSetting('llmProvider', 'openai'),
    model: getSetting('llmModel', ''),
    baseUrl: getSetting('llmBaseUrl', ''),
    apiKey,
  };
}

const ApplicationInput = z.object({
  name: z.string().min(1), baseUrl: z.string().min(1),
  browser: z.enum(['chromium', 'firefox', 'webkit']).default('chromium'),
  headless: z.boolean().default(true),
  viewportWidth: z.number().int().positive().default(1280),
  viewportHeight: z.number().int().positive().default(720),
  defaultTimeoutMs: z.number().int().positive().default(15000),
  ignoreHTTPSErrors: z.boolean().default(false),
  authProfileId: z.string().nullable().optional(),
  setupTestId: z.string().nullable().optional(),
  env: z.record(z.string()).default({}),
});

const AuthInput = z.object({
  name: z.string().min(1),
  type: z.enum(['none', 'basic', 'form', 'basic+form']),
  username: z.string().optional(),
  password: z.string().optional(),
  formUsername: z.string().nullable().optional(),
  formPassword: z.string().nullable().optional(),
  loginUrl: z.string().optional(),
  userField: z.string().optional(),
  passField: z.string().optional(),
  submitLocator: LocatorSchema.optional(),
  successUrlPattern: z.string().optional(),
});

const TestInput = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  applicationId: z.string().min(1),
  mode: z.enum(['manual', 'ai']).default('manual'),
  prompt: z.string().default(''),
  maxSteps: z.number().int().min(1).max(50).default(20),
  steps: z.array(StepSchema).default([]),
  variables: z.record(z.string()).default({}),
  timeoutMs: z.number().int().positive().optional(),
  retries: z.number().int().min(0).max(5).default(0),
  tags: z.array(z.string()).default([]),
  isFlow: z.boolean().default(false),
  detailedReport: z.boolean().default(false),
});

function validateTestDefinition(test: Pick<E2ETest, 'mode' | 'prompt' | 'isFlow' | 'maxSteps'>): void {
  if (test.mode === 'ai') {
    if (!test.prompt.trim()) throw httpError(400, 'An AI test needs a prompt describing what to verify');
    if (test.isFlow) throw httpError(400, 'AI prompt tests cannot be marked as reusable flows — use a manual test for flows');
    if (test.maxSteps < 1 || test.maxSteps > 50) throw httpError(400, 'maxSteps must be between 1 and 50');
  }
}

function seedIfEmpty() {
  const count = rows('SELECT COUNT(*) AS c FROM applications')[0].c as number;
  if (count > 0) return;
  const appId = uid();
  const ts = now();
  exec(`INSERT INTO applications (id, name, base_url, browser, headless, viewport_w, viewport_h,
        default_timeout, ignore_https_errors, env_json, created_at, updated_at)
        VALUES (?, ?, ?, 'chromium', 1, 1280, 720, 15000, 0, '{}', ?, ?)`,
    appId, 'Demo — example.com', 'https://example.com', ts, ts);
  exec(`INSERT INTO tests (id, name, description, application_id, steps_json, variables_json,
        timeout_ms, retries, tags_json, is_flow, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '{}', 60000, 0, '["demo"]', 0, 1, ?, ?)`,
    uid(), 'Demo: load page, verify content, screenshot',
    'Starter test to verify the runner works end to end against a public page.',
    appId,
    JSON.stringify([
      { id: 's1', type: 'navigate', url: '{{baseUrl}}/' },
      { id: 's2', type: 'waitFor', expectation: 'visible', locator: { strategy: 'text', value: 'This domain is for use in documentation examples', nth: 0 } },
      { id: 's3', type: 'assert', assertion: 'containsText', locator: { strategy: 'text', value: 'This domain is for use in documentation examples', nth: 0 }, expected: 'documentation examples' },
      { id: 's4', type: 'screenshot', name: 'demo-final' },
    ]), ts, ts);
}

recoverInterruptedRuns();
seedIfEmpty();

app.get('/api/health', async () => ({ ok: true, db: DB_PATH, pid: process.pid }));

// ---------- Applications ----------
app.get('/api/applications', async () => rows('SELECT * FROM applications ORDER BY created_at').map(rowToApplication));

app.post('/api/applications', async (req, reply) => {
  const data = ApplicationInput.parse(req.body);
  const id = uid(), ts = now();
  exec(`INSERT INTO applications (id, name, base_url, browser, headless, viewport_w, viewport_h,
        default_timeout, ignore_https_errors, auth_profile_id, setup_test_id, env_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, data.name, data.baseUrl, data.browser, data.headless ? 1 : 0,
    data.viewportWidth, data.viewportHeight, data.defaultTimeoutMs,
    data.ignoreHTTPSErrors ? 1 : 0, data.authProfileId ?? null, data.setupTestId ?? null,
    JSON.stringify(data.env), ts, ts);
  return reply.code(201).send(rowToApplication(row('SELECT * FROM applications WHERE id = ?', id)!));
});

app.put('/api/applications/:id', async (req) => {
  const { id } = req.params as { id: string };
  if (!row('SELECT id FROM applications WHERE id = ?', id)) throw httpError(404, 'Application not found');
  updateRow('applications', id, APP_COLUMNS, (req.body ?? {}) as Record<string, unknown>);
  return rowToApplication(row('SELECT * FROM applications WHERE id = ?', id)!);
});

app.delete('/api/applications/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const linked = (row('SELECT COUNT(*) AS c FROM tests WHERE application_id = ?', id)?.c as number) ?? 0;
  if (linked > 0) throw httpError(409, `Cannot delete: ${linked} test(s) still use this application`);
  exec('DELETE FROM secrets WHERE application_id = ?', id);
  exec('DELETE FROM applications WHERE id = ?', id);
  return reply.code(204).send();
});

// ---------- Auth profiles ----------
app.get('/api/auth-profiles', async () => rows('SELECT * FROM auth_profiles ORDER BY created_at').map(rowToAuthProfile));

app.post('/api/auth-profiles', async (req, reply) => {
  const data = AuthInput.parse(req.body);
  const id = uid(), ts = now();
  exec(`INSERT INTO auth_profiles (id, name, type, username, password_enc, form_username, form_password_enc,
        login_url, user_field, pass_field, submit_locator, success_url_pattern, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, data.name, data.type, data.username ?? null,
    data.password ? encrypt(data.password) : null,
    data.formUsername || null,
    data.formPassword ? encrypt(data.formPassword) : null,
    data.loginUrl ?? null, data.userField ?? null, data.passField ?? null,
    data.submitLocator ? JSON.stringify(data.submitLocator) : null,
    data.successUrlPattern ?? null, ts, ts);
  return reply.code(201).send(rowToAuthProfile(row('SELECT * FROM auth_profiles WHERE id = ?', id)!));
});

app.put('/api/auth-profiles/:id', async (req) => {
  const { id } = req.params as { id: string };
  if (!row('SELECT id FROM auth_profiles WHERE id = ?', id)) throw httpError(404, 'Auth profile not found');
  const body = { ...(req.body ?? {}) } as Record<string, unknown>;
  if (typeof body.password === 'string' && body.password && body.password !== '[encrypted]') {
    exec('UPDATE auth_profiles SET password_enc = ? WHERE id = ?', encrypt(body.password), id);
  }
  if (body.formPassword === null) {
    exec('UPDATE auth_profiles SET form_password_enc = NULL WHERE id = ?', id);
  } else if (typeof body.formPassword === 'string' && body.formPassword && body.formPassword !== '[encrypted]') {
    exec('UPDATE auth_profiles SET form_password_enc = ? WHERE id = ?', encrypt(body.formPassword), id);
  }
  delete body.password;
  delete body.formPassword;
  updateRow('auth_profiles', id, AUTH_COLUMNS, body);
  if ('submitLocator' in body) {
    exec('UPDATE auth_profiles SET submit_locator = ? WHERE id = ?',
      body.submitLocator ? JSON.stringify(body.submitLocator) : null, id);
  }
  return rowToAuthProfile(row('SELECT * FROM auth_profiles WHERE id = ?', id)!);
});

app.delete('/api/auth-profiles/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  exec('UPDATE applications SET auth_profile_id = NULL WHERE auth_profile_id = ?', id);
  exec('DELETE FROM auth_profiles WHERE id = ?', id);
  return reply.code(204).send();
});

// ---------- Secrets ----------
app.get('/api/secrets', async (req) => {
  const { applicationId } = req.query as { applicationId?: string };
  const sql = applicationId
    ? 'SELECT id, application_id, key, created_at FROM secrets WHERE application_id = ? ORDER BY key'
    : 'SELECT id, application_id, key, created_at FROM secrets ORDER BY application_id, key';
  return rows(sql, ...(applicationId ? [applicationId] : [])).map((r) => ({
    id: String(r.id), applicationId: String(r.application_id), key: String(r.key), createdAt: String(r.created_at),
  }));
});

app.post('/api/secrets', async (req, reply) => {
  const { applicationId, key, value } = z.object({
    applicationId: z.string().min(1), key: z.string().min(1), value: z.string().min(1),
  }).parse(req.body);
  const existing = row('SELECT id FROM secrets WHERE application_id = ? AND key = ?', applicationId, key);
  if (existing) {
    exec('UPDATE secrets SET value_enc = ? WHERE id = ?', encrypt(value), String(existing.id));
    return { id: String(existing.id), applicationId, key, updated: true };
  }
  const id = uid();
  exec('INSERT INTO secrets (id, application_id, key, value_enc, created_at) VALUES (?, ?, ?, ?, ?)',
    id, applicationId, key, encrypt(value), now());
  return reply.code(201).send({ id, applicationId, key });
});

app.delete('/api/secrets/:id', async (req, reply) => {
  exec('DELETE FROM secrets WHERE id = ?', (req.params as { id: string }).id);
  return reply.code(204).send();
});

// ---------- Tests ----------
app.get('/api/tests', async () => rows('SELECT * FROM tests ORDER BY updated_at DESC').map(rowToTest));
app.get('/api/tests/:id', async (req) => {
  const r = row('SELECT * FROM tests WHERE id = ?', (req.params as { id: string }).id);
  if (!r) throw httpError(404, 'Test not found');
  return rowToTest(r);
});

app.post('/api/tests', async (req, reply) => {
  const data = TestInput.parse(req.body);
  if (!row('SELECT id FROM applications WHERE id = ?', data.applicationId)) throw httpError(400, 'Unknown applicationId');
  validateTestDefinition(data);
  const steps = data.mode === 'ai' ? [] : data.steps;
  // AI runs make several LLM round-trips, so give them a roomier default budget than manual tests.
  const timeoutMs = data.timeoutMs ?? (data.mode === 'ai' ? 180_000 : 60_000);
  const id = uid(), ts = now();
  exec(`INSERT INTO tests (id, name, description, application_id, mode, prompt, max_steps, steps_json, variables_json,
        timeout_ms, retries, tags_json, is_flow, detailed_report, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    id, data.name, data.description, data.applicationId, data.mode, data.mode === 'ai' ? data.prompt.trim() : '',
    data.maxSteps, JSON.stringify(steps), JSON.stringify(data.variables), timeoutMs, data.retries,
    JSON.stringify(data.tags), data.isFlow ? 1 : 0, data.detailedReport ? 1 : 0, ts, ts);
  return reply.code(201).send(rowToTest(row('SELECT * FROM tests WHERE id = ?', id)!));
});

app.put('/api/tests/:id', async (req) => {
  const { id } = req.params as { id: string };
  const existingRow = row('SELECT * FROM tests WHERE id = ?', id);
  if (!existingRow) throw httpError(404, 'Test not found');
  const data = TestInput.partial().parse(req.body);
  if (data.applicationId && !row('SELECT id FROM applications WHERE id = ?', data.applicationId)) {
    throw httpError(400, 'Unknown applicationId');
  }
  const existing = rowToTest(existingRow);
  const next = { ...existing, ...data } as E2ETest;
  validateTestDefinition(next);
  // AI tests never carry manual steps; prompt is trimmed.
  if (next.mode === 'ai') { data.steps = []; data.prompt = next.prompt.trim(); data.isFlow = false; }
  updateRow('tests', id, TEST_COLUMNS, data as Record<string, unknown>);
  exec('UPDATE tests SET version = version + 1 WHERE id = ?', id);
  return rowToTest(row('SELECT * FROM tests WHERE id = ?', id)!);
});

app.delete('/api/tests/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  exec('UPDATE applications SET setup_test_id = NULL WHERE setup_test_id = ?', id);
  exec('DELETE FROM tests WHERE id = ?', id);
  return reply.code(204).send();
});

app.post('/api/tests/:id/duplicate', async (req, reply) => {
  const { id } = req.params as { id: string };
  const orig = row('SELECT * FROM tests WHERE id = ?', id);
  if (!orig) throw httpError(404, 'Test not found');
  const newId = uid(), ts = now();
  exec(`INSERT INTO tests (id, name, description, application_id, mode, prompt, max_steps, steps_json, variables_json,
        timeout_ms, retries, tags_json, is_flow, detailed_report, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    newId, `${String(orig.name)} (copy)`, String(orig.description), String(orig.application_id),
    String(orig.mode ?? 'manual'), String(orig.prompt ?? ''), Number(orig.max_steps) || 20,
    String(orig.steps_json), String(orig.variables_json), Number(orig.timeout_ms),
    Number(orig.retries), String(orig.tags_json), Number(orig.is_flow), Number(orig.detailed_report ?? 0), ts, ts);
  return reply.code(201).send(rowToTest(row('SELECT * FROM tests WHERE id = ?', newId)!));
});

app.get('/api/tests/:id/export', async (req, reply) => {
  const { id } = req.params as { id: string };
  const r = row('SELECT * FROM tests WHERE id = ?', id);
  if (!r) throw httpError(404, 'Test not found');
  const test = rowToTest(r);
  return reply.header('Content-Disposition', `attachment; filename="${test.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.json"`)
    .send(test);
});

app.post('/api/tests/import', async (req, reply) => {
  const data = TestInput.parse(req.body);
  if (!row('SELECT id FROM applications WHERE id = ?', data.applicationId)) throw httpError(400, 'Unknown applicationId');
  return app.inject({ method: 'POST', url: '/api/tests', payload: data }).then((res) => reply.code(res.statusCode).send(res.json()));
});

// ---------- Runs ----------
app.get('/api/runs', async (req) => {
  const { testId, applicationId, status, limit } = req.query as Record<string, string | undefined>;
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  if (testId) { where.push('test_id = ?'); params.push(testId); }
  if (applicationId) { where.push('application_id = ?'); params.push(applicationId); }
  if (status) { where.push('status = ?'); params.push(status); }
  const cap = Math.max(1, Math.min(200, Number(limit) || 50));
  const sql = `SELECT * FROM runs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY rowid DESC LIMIT ?`;
  return rows(sql, ...params, cap).map(rowToRun);
});

app.get('/api/runs/:id', async (req) => {
  const r = row('SELECT * FROM runs WHERE id = ?', (req.params as { id: string }).id);
  if (!r) throw httpError(404, 'Run not found');
  return rowToRun(r);
});

app.post('/api/runs', async (req, reply) => {
  const body = z.object({ testId: z.string().min(1), overrides: z.record(z.unknown()).optional() }).parse(req.body);
  try {
    const id = enqueueRun(body.testId, 'manual', body.overrides as Partial<E2ETest> | undefined);
    return reply.code(201).send(rowToRun(row('SELECT * FROM runs WHERE id = ?', id)!));
  } catch (err) {
    throw httpError(400, err instanceof Error ? err.message : String(err));
  }
});

app.post('/api/runs/:id/cancel', async (req) => {
  const { id } = req.params as { id: string };
  if (!cancelRun(id)) throw httpError(400, 'Run is not active');
  return rowToRun(row('SELECT * FROM runs WHERE id = ?', id)!);
});

app.get('/api/runs/:id/report.pdf', async (req, reply) => {
  const { id } = req.params as { id: string };
  const r = row('SELECT * FROM runs WHERE id = ?', id);
  if (!r) throw httpError(404, 'Run not found');
  const run = rowToRun(r);
  try {
    const pdf = await renderHtmlToPdf(buildRunReportHtml(run, ARTIFACTS_DIR));
    const date = (run.startedAt ?? run.finishedAt ?? now()).slice(0, 10);
    const filename = reportFilename(run.testName, `${date}-${run.id.slice(0, 8)}`);
    return reply
      .type('application/pdf')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', String(pdf.length))
      .send(pdf);
  } catch (err) {
    throw httpError(500, `Could not generate PDF report: ${err instanceof Error ? err.message : String(err)}`);
  }
});

// Run history report: same filters as the Runs page (view + test/application), rendered as one shareable PDF.
app.get('/api/reports/runs.pdf', async (req, reply) => {
  const { view: rawView, testId, applicationId, limit } = req.query as Record<string, string | undefined>;
  const view: ReportView = rawView === 'passed' || rawView === 'failed' || rawView === 'active' ? rawView : 'all';
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  if (testId) { where.push('test_id = ?'); params.push(testId); }
  if (applicationId) { where.push('application_id = ?'); params.push(applicationId); }
  if (view === 'passed') { where.push("status = 'passed'"); }
  else if (view === 'failed') { where.push("status IN ('failed', 'error')"); }
  else if (view === 'active') { where.push("status IN ('queued', 'running')"); }
  const cap = Math.max(1, Math.min(200, Number(limit) || 100));
  const sql = `SELECT * FROM runs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY rowid DESC LIMIT ?`;
  const runs = rows(sql, ...params, cap).map(rowToRun);
  try {
    const pdf = await renderHtmlToPdf(buildRunsReportHtml(runs, view, now()));
    const filename = reportFilename(`run-history-${view}`, now().slice(0, 10));
    return reply
      .type('application/pdf')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Content-Length', String(pdf.length))
      .send(pdf);
  } catch (err) {
    throw httpError(500, `Could not generate PDF report: ${err instanceof Error ? err.message : String(err)}`);
  }
});

app.post('/api/runs/:id/open-trace', async (req) => {
  const { id } = req.params as { id: string };
  const tracePath = path.join(ARTIFACTS_DIR, id, 'trace.zip');
  if (!fs.existsSync(tracePath)) throw httpError(404, 'Trace not available for this run');
  // Use the bundled Playwright CLI (no npx download, works from any working directory).
  const playwrightCli = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js');
  const child = spawn(process.execPath, [playwrightCli, 'show-trace', tracePath], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)), detached: true, stdio: 'ignore', windowsHide: false,
  });
  child.unref();
  return { ok: true, tracePath };
});

app.get('/api/artifacts/:runId/:file', async (req, reply) => {
  const { runId, file } = req.params as { runId: string; file: string };
  if (!/^[a-zA-Z0-9_.-]+$/.test(runId) || !/^[a-zA-Z0-9_.-]+$/.test(file)) {
    throw httpError(400, 'Invalid path');
  }
  const target = path.join(ARTIFACTS_DIR, runId, file);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw httpError(404, 'Artifact not found');
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.zip' ? 'application/zip' : 'application/octet-stream';
  return reply.type(mime).header('Content-Disposition', `inline; filename="${file}"`).send(fs.readFileSync(target));
});

// ---------- Settings ----------
const DEFAULT_MODELS: Record<string, string> = { openai: 'gpt-4o-mini', anthropic: 'claude-sonnet-4-5', 'openai-compatible': '' };

app.get('/api/settings', async () => {
  const llmProvider = getSetting('llmProvider', 'openai');
  return {
    maxConcurrentRuns: Number(getSetting('maxConcurrentRuns', '1')),
    llmProvider,
    llmModel: getSetting('llmModel', '') || DEFAULT_MODELS[llmProvider] || '',
    llmBaseUrl: getSetting('llmBaseUrl', ''),
    llmApiKeyConfigured: Boolean(getSetting('llmApiKey', '')),
  };
});

app.put('/api/settings', async (req) => {
  const body = z.object({
    maxConcurrentRuns: z.number().int().min(1).max(4).optional(),
    llmProvider: z.enum(['openai', 'anthropic', 'openai-compatible']).optional(),
    llmModel: z.string().optional(),
    llmBaseUrl: z.string().optional(),
    llmApiKey: z.string().optional(),
  }).parse(req.body);
  if (body.maxConcurrentRuns != null) setSetting('maxConcurrentRuns', String(body.maxConcurrentRuns));
  if (body.llmProvider != null) setSetting('llmProvider', body.llmProvider);
  if (body.llmModel != null) setSetting('llmModel', body.llmModel.trim());
  if (body.llmBaseUrl != null) setSetting('llmBaseUrl', body.llmBaseUrl.trim());
  if (body.llmApiKey) setSetting('llmApiKey', encrypt(body.llmApiKey));
  pump();
  return { ok: true };
});

// Verify the configured LLM without saving: uses form overrides plus the saved (encrypted) key when none is supplied.
app.post('/api/settings/test-llm', async (req) => {
  const body = z.object({
    llmProvider: z.enum(['openai', 'anthropic', 'openai-compatible']).optional(),
    llmModel: z.string().optional(),
    llmBaseUrl: z.string().optional(),
    llmApiKey: z.string().optional(),
  }).parse(req.body ?? {});
  const saved = savedLlmConfig(body.llmApiKey);
  const config: LlmConfig = {
    provider: body.llmProvider ?? saved.provider,
    model: body.llmModel ?? saved.model,
    baseUrl: body.llmBaseUrl ?? saved.baseUrl,
    apiKey: body.llmApiKey?.trim() ? body.llmApiKey : saved.apiKey,
  };
  const problems = validateLlmConfig(config);
  if (problems.length) throw httpError(400, problems.join(' '));
  try {
    const reply = await chatCompletion(config, [
      { role: 'system', content: 'You are a connectivity check. Reply with exactly: OK' },
      { role: 'user', content: 'Reply with exactly: OK' },
    ], { maxTokens: 32, timeoutMs: 30_000 });
    return { ok: true, reply: reply.trim().slice(0, 200) };
  } catch (err) {
    throw httpError(400, err instanceof Error ? err.message : String(err));
  }
});

// ---------- Built web UI ----------
// Resolved from this file, not process.cwd(), so the UI is found when run from an installed package.
const webDist = fileURLToPath(new URL('../../dist/web/', import.meta.url));
if (fs.existsSync(webDist)) {
  const fastifyStatic = (await import('@fastify/static')).default;
  await app.register(fastifyStatic, { root: webDist, prefix: '/' });
  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
    return reply.sendFile('index.html');
  });
}

const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '127.0.0.1';
app.listen({ port: PORT, host: HOST }).then((address) => {
  console.log(`E2E Tester API listening at ${address}`);
  console.log(`Database: ${DB_PATH}`);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
