/**
 * End-to-end verification of AI prompt tests against a local mock app and a mock LLM.
 * Runs its own API server on a separate port with a throw-away data directory, so it never
 * touches your real database, settings or API key.
 *
 *   npm run test:ai
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';

const APP_PORT = Number(process.env.AI_TEST_PORT || 4188);
const TARGET_PORT = Number(process.env.AI_TEST_TARGET_PORT || 4600);
const LLM_PORT = Number(process.env.AI_TEST_LLM_PORT || 4601);
const API = `http://127.0.0.1:${APP_PORT}/api`;
const TARGET = `http://127.0.0.1:${TARGET_PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-tester-ai-'));

const BASIC_USER = 'basicuser';
const SITE_USER = 'siteuser';
const SITE_PASS = 'sitepass-AI-smoke';
const SECRET_VALUE = 'vault-secret-AI-smoke';
const LLM_KEY = 'mock-llm-key-AI-smoke';

let passed = 0, failed = 0;
function check(label: string, condition: boolean, detail = '') {
  if (condition) { passed++; console.log(`  \u2713 ${label}`); }
  else { failed++; console.log(`  \u2717 ${label}${detail ? ` — ${detail}` : ''}`); }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

async function api<T = any>(method: string, p: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(API + p, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
async function ok<T = any>(method: string, p: string, body?: unknown): Promise<T> {
  const res = await api<T>(method, p, body);
  if (res.status >= 400) throw new Error(`${method} ${p} → ${res.status}: ${JSON.stringify(res.data)}`);
  return res.data;
}
async function waitRun(runId: string, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const run = await ok('GET', `/runs/${runId}`);
    if (!['queued', 'running'].includes(run.status)) return run;
    await wait(250);
  }
  throw new Error('Timed out waiting for AI run');
}

/* ------------------------------------------------------------------ */
/* Mock target application: form login → welcome → profile edit        */
/* ------------------------------------------------------------------ */
const sessions = new Map<string, { displayName: string }>();
let sidCounter = 0;

function loginPage(error = '') {
  return `<!doctype html><html><head><title>Sign in — Mock App</title></head><body>
  <main><h1>Sign in</h1>${error ? `<p role="alert">${error}</p>` : ''}
  <form method="post" action="/login">
    <label for="username">Username</label><input id="username" name="username" autocomplete="username">
    <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password">
    <button type="submit">Sign in</button>
  </form></main></body></html>`;
}
function welcomePage() {
  return `<!doctype html><html><head><title>Welcome — Mock App</title></head><body>
  <nav><a href="/welcome">Home</a> <a href="/profile">Profile</a></nav>
  <main><h1>Welcome, ${SITE_USER}</h1><p>This is your account overview. No balance information is available here.</p></main>
  </body></html>`;
}
function profilePage(session: { displayName: string }, saved: boolean) {
  return `<!doctype html><html><head><title>Profile — Mock App</title></head><body>
  <nav><a href="/welcome">Home</a> <a href="/profile">Profile</a></nav>
  <main><h1>Profile</h1>
  ${saved ? `<div role="status">Profile saved for ${escapeHtml(session.displayName)}</div>` : ''}
  <form method="post" action="/profile">
    <label for="displayName">Display name</label>
    <input id="displayName" name="displayName" value="${escapeHtml(session.displayName)}" placeholder="Your name">
    <button type="submit">Save changes</button>
  </form></main></body></html>`;
}
function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k) out[k] = decodeURIComponent(rest.join('='));
  }
  return out;
}
function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}
function sendHtml(res: http.ServerResponse, html: string, status = 200) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

const targetServer = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', TARGET);
  const sid = parseCookies(req.headers.cookie).sid;
  const session = sid ? sessions.get(sid) : undefined;

  if (url.pathname === '/login' && req.method === 'GET') return sendHtml(res, loginPage());
  if (url.pathname === '/login' && req.method === 'POST') {
    const form = new URLSearchParams(await readBody(req));
    if (form.get('username') === SITE_USER && form.get('password') === SITE_PASS) {
      const newSid = `s${++sidCounter}`;
      sessions.set(newSid, { displayName: SITE_USER });
      res.writeHead(302, { location: '/welcome', 'set-cookie': `sid=${newSid}; Path=/; HttpOnly` });
      return res.end();
    }
    return sendHtml(res, loginPage('Invalid username or password'), 401);
  }
  if (!session) { res.writeHead(302, { location: '/login' }); return res.end(); }

  if (url.pathname === '/welcome') return sendHtml(res, welcomePage());
  if (url.pathname === '/profile' && req.method === 'GET') return sendHtml(res, profilePage(session, url.searchParams.get('saved') === '1'));
  if (url.pathname === '/profile' && req.method === 'POST') {
    const form = new URLSearchParams(await readBody(req));
    session.displayName = form.get('displayName') ?? session.displayName;
    res.writeHead(302, { location: '/profile?saved=1' });
    return res.end();
  }
  if (url.pathname === '/') { res.writeHead(302, { location: session ? '/welcome' : '/login' }); return res.end(); }
  res.writeHead(404); res.end('Not found');
});

/* ------------------------------------------------------------------ */
/* Mock LLM: OpenAI-compatible + Anthropic routes, scripted decisions   */
/* ------------------------------------------------------------------ */
const llmRequests: Array<{ path: string; headers: http.IncomingHttpHeaders; body: string }> = [];
let decisionCalls = 0;

function refOf(line: string): string {
  return line.slice(1, line.indexOf(']'));
}
function scriptedDecision(user: string): unknown {
  decisionCalls++;
  if (user.includes('Keep scrolling forever')) {
    return { thought: 'Keep scrolling as requested.', action: 'scroll', value: 'down' };
  }
  if (user.includes('Recover from bad reply')) {
    // First answer is not JSON at all; after being told about it, finish successfully.
    if (!user.includes('not a valid action')) return 'Sure, I will click the first button now.';
    return { thought: 'The previous reply was malformed; the page is loaded.', action: 'finish', passed: true, summary: 'Recovered after an invalid reply and verified the start page.' };
  }
  if (user.includes('account balance')) {
    return { thought: 'Check the page for the balance.', action: 'finish', passed: false, summary: 'The page shows no account balance, so $1,000,000 cannot be verified.' };
  }
  const urlMatch = user.match(/^URL: (.+)$/m);
  const pathname = urlMatch ? new URL(urlMatch[1].trim()).pathname : '/';
  const elements = user.split('\n').filter((l) => /^\[e\d+\] /.test(l));
  const pageText = user.split('Visible page text:\n')[1]?.split('\nWhat is the single next action?')[0] ?? '';

  if (pathname === '/profile') {
    if (pageText.includes('Profile saved for QA Bot')) {
      return { thought: 'The confirmation message is visible.', action: 'finish', passed: true, summary: "The page confirms 'Profile saved for QA Bot'." };
    }
    const input = elements.find((l) => l.includes('textbox "Display name"'));
    if (input && !input.includes('value="QA Bot"')) {
      return { thought: 'Type the new display name.', action: 'fill', ref: refOf(input), value: 'QA Bot' };
    }
    const save = elements.find((l) => l.includes('button "Save changes"'));
    if (save) return { thought: 'Submit the profile form.', action: 'click', ref: refOf(save) };
    return { thought: 'Form controls missing.', action: 'finish', passed: false, summary: 'The profile form controls were not found.' };
  }
  if (pathname === '/welcome') {
    const profile = elements.find((l) => l.includes('link "Profile"'));
    if (profile) return { thought: 'Open the Profile page from the navigation.', action: 'click', ref: refOf(profile) };
    return { thought: 'No profile link; navigate directly.', action: 'navigate', value: '/profile' };
  }
  return { thought: 'Go back to the start page.', action: 'navigate', value: '/welcome' };
}

const llmServer = http.createServer(async (req, res) => {
  const raw = await readBody(req);
  llmRequests.push({ path: req.url ?? '', headers: req.headers, body: raw });
  let body: any = {};
  try { body = JSON.parse(raw); } catch { /* ignore */ }
  const send = (payload: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };

  if ((req.url ?? '').startsWith('/v1/messages')) {
    // Anthropic route — used only for the connection test.
    return send({ id: 'msg_mock', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'OK' }] });
  }
  if ((req.url ?? '').startsWith('/v1/chat/completions')) {
    const messages: Array<{ role: string; content: string }> = body.messages ?? [];
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const decision = scriptedDecision(lastUser);
    const content = lastUser.includes('Reply with exactly: OK') ? 'OK' : typeof decision === 'string' ? decision : JSON.stringify(decision);
    return send({ id: 'chatcmpl-mock', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'Unknown mock LLM route' } }));
});

async function listen(server: http.Server, port: number, label: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  console.log(`${label} listening on http://127.0.0.1:${port}`);
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */
let serverProc: ChildProcess | undefined;
async function cleanup() {
  if (serverProc?.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(serverProc.pid), '/T', '/F'], { windowsHide: true });
    else serverProc.kill('SIGTERM');
  }
  await new Promise<void>((resolve) => targetServer.close(() => resolve()));
  await new Promise<void>((resolve) => llmServer.close(() => resolve()));
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}

async function main() {
  await listen(targetServer, TARGET_PORT, 'Mock target app');
  await listen(llmServer, LLM_PORT, 'Mock LLM');
  console.log(`Starting throw-away API server on :${APP_PORT} (data: ${DATA_DIR})`);
  serverProc = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(APP_PORT), E2E_DATA_DIR: DATA_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let serverLog = '';
  serverProc.stdout?.on('data', (d: Buffer) => { serverLog += d.toString(); });
  serverProc.stderr?.on('data', (d: Buffer) => { serverLog += d.toString(); });

  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${API}/health`);
      if (res.ok) { ready = true; break; }
    } catch { /* not up yet */ }
    await wait(200);
  }
  if (!ready) throw new Error(`Test server did not start.\n${serverLog}`);

  // ---- 1. Defaults: OpenAI + gpt-4o-mini ----
  console.log('\nDefaults & LLM configuration');
  const defaults = await ok('GET', '/settings');
  check('default provider is OpenAI', defaults.llmProvider === 'openai', JSON.stringify(defaults));
  check('default model is pre-filled (gpt-4o-mini)', defaults.llmModel === 'gpt-4o-mini', String(defaults.llmModel));
  check('no API key configured on a fresh install', defaults.llmApiKeyConfigured === false);

  const noKeyTest = await api('POST', '/settings/test-llm', {});
  check('OpenAI connection test without a key explains what is missing', noKeyTest.status === 400 && /API key/i.test(String(noKeyTest.data?.message)), JSON.stringify(noKeyTest.data));

  await ok('PUT', '/settings', {
    llmProvider: 'openai-compatible', llmModel: 'mock-model', llmBaseUrl: `http://127.0.0.1:${LLM_PORT}/v1`, llmApiKey: LLM_KEY,
  });
  const savedSettings = await ok('GET', '/settings');
  check('settings save provider/model/base URL and hide the key', savedSettings.llmProvider === 'openai-compatible' && savedSettings.llmBaseUrl.endsWith('/v1') && savedSettings.llmApiKeyConfigured === true && !JSON.stringify(savedSettings).includes(LLM_KEY), JSON.stringify(savedSettings));

  const conn = await api('POST', '/settings/test-llm', {});
  check('OpenAI-compatible connection test succeeds using the saved key', conn.status === 200 && conn.data.ok === true && conn.data.reply === 'OK', JSON.stringify(conn.data));
  const anthropicConn = await api('POST', '/settings/test-llm', { llmProvider: 'anthropic', llmModel: 'mock-claude', llmBaseUrl: `http://127.0.0.1:${LLM_PORT}` });
  check('Anthropic adapter connection test succeeds', anthropicConn.status === 200 && anthropicConn.data.reply === 'OK', JSON.stringify(anthropicConn.data));
  const afterConn = await ok('GET', '/settings');
  check('connection test does not overwrite saved settings', afterConn.llmProvider === 'openai-compatible' && afterConn.llmModel === 'mock-model');

  // ---- 2. Target application, auth profile, secret ----
  console.log('\nApplication & auth setup');
  const auth = await ok('POST', '/auth-profiles', {
    name: 'Mock site login', type: 'form', username: SITE_USER, password: SITE_PASS,
    loginUrl: '/login', userField: 'label=Username', passField: 'label=Password',
    submitLocator: { strategy: 'role', value: 'button', name: 'Sign in' }, successUrlPattern: '**/welcome',
  });
  const app = await ok('POST', '/applications', {
    name: 'Mock AI target', baseUrl: TARGET, browser: 'chromium', headless: true,
    viewportWidth: 1280, viewportHeight: 720, defaultTimeoutMs: 6000, ignoreHTTPSErrors: false,
    authProfileId: auth.id, env: {},
  });
  await ok('POST', '/secrets', { applicationId: app.id, key: 'TOP_SECRET', value: SECRET_VALUE });

  // ---- 3. Validation of AI test definitions ----
  const noPrompt = await api('POST', '/tests', { name: 'bad ai', applicationId: app.id, mode: 'ai', prompt: '   ' });
  check('AI test without a prompt is rejected', noPrompt.status === 400 && /prompt/i.test(String(noPrompt.data?.message)), JSON.stringify(noPrompt.data));
  const flowAi = await api('POST', '/tests', { name: 'bad flow ai', applicationId: app.id, mode: 'ai', prompt: 'Do something', isFlow: true });
  check('AI test cannot be marked as a reusable flow', flowAi.status === 400, JSON.stringify(flowAi.data));
  const defaultAi = await ok('POST', '/tests', { name: 'ai defaults', applicationId: app.id, mode: 'ai', prompt: 'Do something' });
  check('AI tests get a roomier default timeout (180s) and default budget of 20 actions', defaultAi.timeoutMs === 180000 && defaultAi.maxSteps === 20, JSON.stringify({ timeoutMs: defaultAi.timeoutMs, maxSteps: defaultAi.maxSteps }));
  const defaultManual = await ok('POST', '/tests', { name: 'manual defaults', applicationId: app.id, mode: 'manual' });
  check('manual tests keep the 60s default timeout', defaultManual.timeoutMs === 60000, String(defaultManual.timeoutMs));
  await ok('DELETE', `/tests/${defaultAi.id}`);
  await ok('DELETE', `/tests/${defaultManual.id}`);

  // ---- 4. Passing AI test (form login + dynamic click/fill/click/finish) ----
  console.log('\nAI test #1 — goal achieved');
  const aiTest = await ok('POST', '/tests', {
    name: 'AI: update profile display name', applicationId: app.id, mode: 'ai',
    description: 'Dynamic profile edit', maxSteps: 10, timeoutMs: 120_000,
    prompt: "Open {{baseUrl}}/profile (the Profile page), set the Display name to 'QA Bot', click 'Save changes', and verify the page confirms 'Profile saved for QA Bot'.",
  });
  check('AI test is stored with mode=ai, prompt and empty manual steps', aiTest.mode === 'ai' && aiTest.prompt.includes('Profile page') && aiTest.maxSteps === 10 && aiTest.steps.length === 0);

  const started = await ok('POST', '/runs', { testId: aiTest.id });
  // Live progress: while running, logs/steps should already be flushed before completion.
  let sawLiveLogs = false;
  for (let i = 0; i < 20; i++) {
    await wait(200);
    const live = await ok('GET', `/runs/${started.id}`);
    if (live.status === 'running' && (live.logs.length > 0 || live.stepResults.length > 0)) { sawLiveLogs = true; break; }
    if (!['queued', 'running'].includes(live.status)) break;
  }
  check('live progress is flushed to the run while the AI is working', sawLiveLogs);
  const run1 = await waitRun(started.id);
  const stepText = run1.stepResults.map((s: any) => `${s.status}:${s.description}`).join(' | ');
  check('AI run passes', run1.status === 'passed' && run1.error === null, `status=${run1.status} error=${run1.error} steps=${stepText}`);
  check('agent clicked Profile, filled the name, saved, and finished', run1.stepResults.length === 4
    && /Click "Profile"/.test(run1.stepResults[0]?.description) && run1.stepResults[0]?.status === 'passed'
    && /Fill "Display name"/.test(run1.stepResults[1]?.description) && run1.stepResults[1]?.status === 'passed'
    && /Click "Save changes"/.test(run1.stepResults[2]?.description) && run1.stepResults[2]?.status === 'passed'
    && /Finish — goal achieved/.test(run1.stepResults[3]?.description) && run1.stepResults[3]?.status === 'passed', stepText);
  check('passing AI run has final screenshot and no trace', run1.artifacts.includes('ai-final.png') && !run1.artifacts.includes('trace.zip'), run1.artifacts.join(','));
  check('run snapshot records AI mode and prompt', run1.testSnapshot?.mode === 'ai' && run1.testSnapshot?.prompt.includes('Profile page'));
  check('logs show goal, provider/model, actions and the finish proof', (run1.logs as string[]).some((l: string) => l.startsWith('Goal: ')) && run1.logs.some((l: string) => l.includes('LLM: openai-compatible')) && run1.logs.some((l: string) => l.includes('Step 1/10')) && run1.logs.some((l: string) => l.includes('✓ The page confirms')), JSON.stringify(run1.logs));
  check('logs never contain the login password, LLM key or vault secret', !JSON.stringify(run1.logs).includes(SITE_PASS) && !JSON.stringify(run1.logs).includes(LLM_KEY) && !JSON.stringify(run1.logs).includes(SECRET_VALUE));
  const shotRes = await fetch(`${API}/artifacts/${run1.id}/ai-final.png`);
  const shotBytes = Buffer.from(await shotRes.arrayBuffer());
  check('final screenshot artifact is a real PNG', shotRes.status === 200 && shotBytes.subarray(1, 4).toString() === 'PNG', `status=${shotRes.status} bytes=${shotBytes.length}`);

  // ---- 4b. AI test where the application baseUrl is stored in a vault secret ----
  console.log('\nAI test — application baseUrl from secret');
  const secretApp = await ok('POST', '/applications', {
    name: 'Mock AI target (secret baseUrl)', baseUrl: '{{secrets.baseUrl}}', browser: 'chromium', headless: true,
    viewportWidth: 1280, viewportHeight: 720, defaultTimeoutMs: 6000, ignoreHTTPSErrors: false,
    authProfileId: auth.id, env: {},
  });
  await ok('POST', '/secrets', { applicationId: secretApp.id, key: 'baseUrl', value: TARGET });
  const secretBaseTest = await ok('POST', '/tests', {
    name: 'AI: secret-derived baseUrl', applicationId: secretApp.id, mode: 'ai', maxSteps: 10, timeoutMs: 120_000,
    prompt: "Open {{baseUrl}}/profile (the Profile page), set the Display name to 'QA Bot', click 'Save changes', and verify the page confirms 'Profile saved for QA Bot'.",
  });
  const runSecretBase = await waitRun((await ok('POST', '/runs', { testId: secretBaseTest.id })).id);
  check('AI run resolves an application baseUrl that references {{secrets.baseUrl}}',
    runSecretBase.status === 'passed' && runSecretBase.error === null,
    `status=${runSecretBase.status} error=${runSecretBase.error} logs=${JSON.stringify(runSecretBase.logs).slice(0, 500)}`);

  // ---- 5. Failing AI test (goal not achieved → failed, trace + fail screenshot) ----
  console.log('\nAI test #2 — goal not achieved');
  const failTest = await ok('POST', '/tests', {
    name: 'AI: verify account balance', applicationId: app.id, mode: 'ai', maxSteps: 6, timeoutMs: 120_000,
    prompt: 'Verify the account balance shows $1,000,000.',
  });
  const run2 = await waitRun((await ok('POST', '/runs', { testId: failTest.id })).id);
  check('AI run fails when the goal is not met', run2.status === 'failed' && String(run2.error).startsWith('AI could not complete the goal'), `status=${run2.status} error=${run2.error}`);
  check('failure summary explains what was observed', String(run2.error).includes('no account balance'), String(run2.error));
  check('failed run keeps failure screenshot and trace', run2.artifacts.includes('ai-fail.png') && run2.artifacts.includes('trace.zip') && !run2.artifacts.includes('ai-final.png'), run2.artifacts.join(','));
  const lastStep2 = run2.stepResults[run2.stepResults.length - 1];
  check('finish step is recorded as failed with the failure screenshot attached', lastStep2?.status === 'failed' && /Finish — goal not achieved/.test(lastStep2?.description) && lastStep2?.screenshot === 'ai-fail.png', JSON.stringify(lastStep2));

  // ---- 6. Step budget exhausted → failed + trace ----
  console.log('\nAI test #3 — step budget');
  const limitTest = await ok('POST', '/tests', {
    name: 'AI: endless scrolling', applicationId: app.id, mode: 'ai', maxSteps: 2, timeoutMs: 120_000,
    prompt: 'Keep scrolling forever.',
  });
  const callsBefore = decisionCalls;
  const run3 = await waitRun((await ok('POST', '/runs', { testId: limitTest.id })).id);
  check('AI run fails at the action limit instead of looping forever', run3.status === 'failed' && /Step limit reached/.test(String(run3.error)) && run3.stepResults.length === 3, `status=${run3.status} steps=${run3.stepResults.length} error=${run3.error}`);
  check('step budget was respected (exactly 2 LLM decisions)', decisionCalls - callsBefore === 2, `calls=${decisionCalls - callsBefore}`);
  check('step-limit failure keeps failure screenshot and trace', run3.artifacts.includes('ai-fail.png') && run3.artifacts.includes('trace.zip'), run3.artifacts.join(','));

  // ---- 6b. Invalid LLM output consumes an action and is fed back as history ----
  console.log('\nAI test #4 — malformed LLM reply recovery');
  const recoverTest = await ok('POST', '/tests', {
    name: 'AI: recover from malformed reply', applicationId: app.id, mode: 'ai', maxSteps: 4, timeoutMs: 120_000,
    prompt: 'Recover from bad reply.',
  });
  const callsBeforeRecover = decisionCalls;
  const runMalformed = await waitRun((await ok('POST', '/runs', { testId: recoverTest.id })).id);
  check('a malformed LLM reply is recorded as a failed action and the agent recovers on the next turn',
    runMalformed.status === 'passed' && runMalformed.stepResults.length === 2
      && runMalformed.stepResults[0]?.status === 'failed' && /invalid AI response/i.test(runMalformed.stepResults[0]?.description)
      && runMalformed.stepResults[1]?.status === 'passed' && /Finish — goal achieved/.test(runMalformed.stepResults[1]?.description) && runMalformed.stepResults[1]?.type === 'ai'
      && decisionCalls - callsBeforeRecover === 2,
    `status=${runMalformed.status} calls=${decisionCalls - callsBeforeRecover} steps=${JSON.stringify(runMalformed.stepResults)}`);

  // ---- 7. Secrets never reach the LLM ----
  console.log('\nPrivacy & compatibility');
  const allLlmTraffic = llmRequests.map((r) => r.body).join('\n');
  const allLlmHeaders = llmRequests.map((r) => JSON.stringify(r.headers)).join('\n');
  check('no app password or vault secret is ever sent to the LLM', !allLlmTraffic.includes(SITE_PASS) && !allLlmTraffic.includes(SECRET_VALUE) && !allLlmHeaders.includes(SITE_PASS) && !allLlmTraffic.includes(BASIC_USER));
  check('LLM API key is sent only as an Authorization header, never in request bodies or logs', !allLlmTraffic.includes(LLM_KEY) && allLlmHeaders.includes('Bearer') && !JSON.stringify([run1.logs, run2.logs, run3.logs]).includes(LLM_KEY));
  check('mock LLM saw real observations and actions across runs', decisionCalls >= 7 && allLlmTraffic.includes('Visible interactive elements') && allLlmTraffic.includes('Profile saved for QA Bot'), `decisionCalls=${decisionCalls}`);
  check('malformed-reply feedback is sent back to the model in the action history', allLlmTraffic.includes('was not a valid action'));
  check('prompt variables like {{baseUrl}} are interpolated before reaching the LLM', allLlmTraffic.includes(`Open ${TARGET}/profile`) && !allLlmTraffic.includes('{{baseUrl}}'), 'interpolated goal not found in LLM traffic');

  // ---- 8. Manual tests still work alongside AI tests ----
  console.log('\nManual mode regression');
  const manualTest = await ok('POST', '/tests', {
    name: 'Manual: profile page loads', applicationId: app.id, mode: 'manual', steps: [
      { id: 's1', type: 'navigate', url: '{{baseUrl}}/' },
      { id: 's2', type: 'assert', assertion: 'visible', locator: { strategy: 'role', value: 'link', name: 'Profile' }, expected: '' },
    ],
  });
  check('manual test still stores steps and mode=manual', manualTest.mode === 'manual' && manualTest.steps.length === 2);
  const run4 = await waitRun((await ok('POST', '/runs', { testId: manualTest.id })).id);
  check('manual test runs through auth and passes next to AI tests', run4.status === 'passed' && run4.error === null, `status=${run4.status} error=${run4.error}`);
  const testsNow = await ok('GET', '/tests');
  check('tests list contains both modes', testsNow.some((t: any) => t.mode === 'ai') && testsNow.some((t: any) => t.mode === 'manual' && t.steps.length > 0));

  console.log(`\n${failed === 0 ? 'AI SMOKE TEST PASSED' : `AI SMOKE TEST FAILED (${failed} checks)`} — ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error('AI smoke test crashed:', err);
  process.exitCode = 1;
}).finally(async () => {
  await cleanup();
});
