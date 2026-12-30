/**
 * End-to-end smoke test for the E2E Tester itself.
 *
 * 1. Starts a local mock target app protected by an HTTP Basic popup AND a site login form.
 * 2. Creates auth profile, application, reusable login flow and tests through the public API.
 * 3. Runs them and verifies pass/fail outcomes, step results and artifacts.
 *
 * Usage: npm run test:smoke   (requires the server to be running: npm start)
 */
import http from 'node:http';
import crypto from 'node:crypto';

const API = process.env.API_URL || 'http://127.0.0.1:4173';
const TARGET_PORT = 4599;
const BASIC_USER = 'basicuser';
const BASIC_PASS = 'basicpass';
const SITE_USER = 'siteuser';
const SITE_PASS = 'sitepass';

const expectedAuth = 'Basic ' + Buffer.from(`${BASIC_USER}:${BASIC_PASS}`).toString('base64');
let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const json = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(API + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  return data;
};

/* ------------------------- Mock target application ------------------------- */
function page(title: string, body: string) {
  return `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
}

const server = http.createServer((req, res) => {
  if (req.headers.authorization !== expectedAuth) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Smoke Intranet"' });
    res.end('Unauthorized');
    return;
  }
  const url = new URL(req.url!, `http://127.0.0.1:${TARGET_PORT}`);
  const cookie = req.headers.cookie ?? '';
  const loggedIn = cookie.includes('session=ok');

  if (url.pathname === '/login' && req.method === 'GET') {
    const err = url.searchParams.get('error') ? '<p id="error">Invalid username or password</p>' : '';
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(page('Sign in', `
      <h1>Sign in</h1>${err}
      <form method="post" action="/login">
        <label for="username">Username</label><input id="username" name="username" type="text" />
        <label for="password">Password</label><input id="password" name="password" type="password" />
        <button type="submit">Sign in</button>
      </form>`));
    return;
  }
  if (url.pathname === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const params = new URLSearchParams(body);
      if (params.get('username') === SITE_USER && params.get('password') === SITE_PASS) {
        res.writeHead(302, { 'Set-Cookie': 'session=ok; Path=/; HttpOnly', Location: '/dashboard' });
        res.end();
      } else {
        res.writeHead(302, { Location: '/login?error=1' });
        res.end();
      }
    });
    return;
  }
  if (url.pathname === '/dashboard' && req.method === 'GET') {
    if (!loggedIn) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(page('Dashboard', `
      <h1>Dashboard</h1>
      <p>Welcome, <span data-testid="user">${SITE_USER}</span></p>
      <div data-testid="status">Ready</div>
      <button id="inc" onclick="document.querySelector('[data-testid=count]').textContent = String(Number(document.querySelector('[data-testid=count]').textContent) + 1)">Increment</button>
      <span data-testid="count">0</span>
      <label for="search">Search</label><input id="search" name="search" />
      <a href="/login">Sign out</a>`));
    return;
  }
  if (url.pathname === '/api/items') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ items: [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }] }));
    return;
  }
  res.writeHead(404); res.end('Not found');
});

async function waitForRun(runId: string, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const run = await json('GET', `/api/runs/${runId}`);
    if (!['queued', 'running'].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Run ${runId} did not finish within ${timeoutMs}ms`);
}

async function main() {
  await new Promise<void>((resolve) => server.listen(TARGET_PORT, '127.0.0.1', resolve));
  console.log(`Mock target app listening on http://127.0.0.1:${TARGET_PORT}`);

  const health = await json('GET', '/api/health');
  console.log(`Server OK: ${JSON.stringify(health)}`);

  const suffix = crypto.randomBytes(3).toString('hex');
  const baseUrl = `http://127.0.0.1:${TARGET_PORT}`;

  // Secret for the site password (encrypted at rest)
  const app = await json('POST', '/api/applications', {
    name: `Smoke target ${suffix}`, baseUrl, browser: 'chromium', headless: true,
    viewportWidth: 1280, viewportHeight: 720, defaultTimeoutMs: 8000, ignoreHTTPSErrors: false, env: {},
  });

  const auth = await json('POST', '/api/auth-profiles', {
    name: `Smoke auth ${suffix}`, type: 'basic+form',
    username: BASIC_USER, password: BASIC_PASS,
    formUsername: SITE_USER, formPassword: SITE_PASS,
    loginUrl: '/login', userField: 'label=Username', passField: 'label=Password',
    submitLocator: { strategy: 'role', value: 'button', name: 'Sign in' },
    successUrlPattern: '**/dashboard',
  });
  await json('PUT', `/api/applications/${app.id}`, { authProfileId: auth.id });

  // secret must not be readable back
  await json('POST', '/api/secrets', { applicationId: app.id, key: 'SITE_USER', value: SITE_USER });
  await json('POST', '/api/secrets', { applicationId: app.id, key: 'SITE_PASS', value: SITE_PASS });
  const secretsList = await json('GET', `/api/secrets?applicationId=${app.id}`);
  check('secrets API never returns values', secretsList.length === 2 && !JSON.stringify(secretsList).includes(SITE_PASS));

  const loginFlow = await json('POST', '/api/tests', {
    name: `Flow: site login ${suffix}`, description: 'Reusable website login', applicationId: app.id, isFlow: true,
    steps: [
      { id: 'l1', type: 'navigate', url: '{{baseUrl}}/login' },
      { id: 'l2', type: 'fill', locator: { strategy: 'label', value: 'Username' }, value: '{{secrets.SITE_USER}}' },
      { id: 'l3', type: 'fill', locator: { strategy: 'label', value: 'Password' }, value: '{{secrets.SITE_PASS}}' },
      { id: 'l4', type: 'click', locator: { strategy: 'role', value: 'button', name: 'Sign in' }, fallbacks: [{ strategy: 'css', value: 'form button[type=submit]' }] },
      { id: 'l5', type: 'waitFor', expectation: 'url', value: '**/dashboard' },
    ],
  });

  const mainTest = await json('POST', '/api/tests', {
    name: `Smoke: full flow ${suffix}`, description: 'Login + interactions + assertions + extract + API + screenshot',
    applicationId: app.id,
    variables: { searchTerm: 'hello world' },
    steps: [
      { id: 'm1', type: 'subFlow', testId: loginFlow.id },
      { id: 'm2', type: 'assert', assertion: 'visible', locator: { strategy: 'role', value: 'heading', name: 'Dashboard' }, expected: '' },
      { id: 'm3', type: 'assert', assertion: 'visible', locator: { strategy: 'testId', value: 'missing-primary' }, fallbacks: [{ strategy: 'testId', value: 'status' }], expected: '', description: 'Fallback locator resolves' },
      { id: 'm4', type: 'click', locator: { strategy: 'role', value: 'button', name: 'Increment' }, fallbacks: [{ strategy: 'css', value: '#inc' }] },
      { id: 'm5', type: 'click', locator: { strategy: 'role', value: 'button', name: 'Increment' }, fallbacks: [{ strategy: 'css', value: '#inc' }] },
      { id: 'm6', type: 'assert', assertion: 'text', locator: { strategy: 'testId', value: 'count' }, expected: '2' },
      { id: 'm7', type: 'fill', locator: { strategy: 'label', value: 'Search' }, value: '{{searchTerm}}' },
      { id: 'm8', type: 'assert', assertion: 'value', locator: { strategy: 'label', value: 'Search' }, expected: 'hello world' },
      { id: 'm9', type: 'extract', locator: { strategy: 'testId', value: 'user' }, extract: 'text', variable: 'who' },
      { id: 'm10', type: 'assert', assertion: 'containsText', locator: { strategy: 'testId', value: 'status' }, expected: '{{who}}', description: 'Uses extracted variable and is expected to fail unless status contains user' },
      { id: 'm11', type: 'apiRequest', method: 'GET', url: '{{baseUrl}}/api/items', expectStatus: 200 },
      { id: 'm12', type: 'screenshot', name: 'smoke-final' },
    ],
  });

  console.log('\nRunning main smoke test (expected to fail on m10 only — proves step failure reporting)…');
  const runStart = await json('POST', '/api/runs', { testId: mainTest.id });
  const run = await waitForRun(runStart.id);
  const passedCount = run.stepResults.filter((s: any) => s.status === 'passed').length;
  const failedSteps = run.stepResults.filter((s: any) => s.status === 'failed');
  console.log(`Run status: ${run.status} · passed steps: ${passedCount} · failed: ${failedSteps.map((s: any) => s.stepId).join(',')} · duration ${run.durationMs}ms`);
  check('basic+form auth + subFlow (5 inner steps) + 9 steps pass', passedCount === 14, `passed=${passedCount}`);
  check('expected step m10 fails', failedSteps.length === 1 && failedSteps[0].stepId === 'm10', failedSteps[0]?.error?.slice(0, 120));
  check('failure captured screenshot + trace', run.artifacts.includes('trace.zip') && run.artifacts.some((a: string) => a.startsWith('fail-')), run.artifacts.join(', '));
  check('logs redact secrets', !run.logs.join('\n').includes(SITE_PASS) && !run.logs.join('\n').includes(BASIC_PASS));

  // Now update m10 to a correct assertion and re-run — should pass fully.
  const fixedSteps = mainTest.steps.map((s: any) => s.id === 'm10'
    ? { id: 'm10', type: 'assert', assertion: 'text', locator: { strategy: 'testId', value: 'user' }, expected: '{{who}}' }
    : s);
  const fixed = await json('PUT', `/api/tests/${mainTest.id}`, { steps: fixedSteps });
  void fixed;
  console.log('\nRunning corrected smoke test (expected to pass)…');
  const run2Start = await json('POST', '/api/runs', { testId: mainTest.id });
  const run2 = await waitForRun(run2Start.id);
  console.log(`Run status: ${run2.status} · steps passed: ${run2.stepResults.filter((s: any) => s.status === 'passed').length}/${run2.stepResults.length} · duration ${run2.durationMs}ms`);
  if (run2.status !== 'passed') {
    for (const s of run2.stepResults.filter((x: any) => x.status !== 'passed')) console.log(`   failed ${s.stepId}: ${s.error}`);
    console.log(run2.logs.join('\n'));
  }
  check('corrected test passes', run2.status === 'passed');
  check('passing run has screenshot artifact', run2.artifacts.includes('smoke-final.png'), run2.artifacts.join(', '));
  check('passing run has no trace.zip (trace retained on failure only)', !run2.artifacts.includes('trace.zip'));

  // Retry behaviour: test that fails once then... skip (retries covered by same loop).
  // Cleanup to keep the app tidy
  await json('DELETE', `/api/tests/${mainTest.id}`);
  await json('DELETE', `/api/tests/${loginFlow.id}`);
  await json('DELETE', `/api/applications/${app.id}`);
  await json('DELETE', `/api/auth-profiles/${auth.id}`);

  console.log(`\n${failures === 0 ? 'SMOKE TEST PASSED' : `SMOKE TEST FAILED (${failures} checks)`}`);
  server.close();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  server.close();
  process.exit(1);
});
