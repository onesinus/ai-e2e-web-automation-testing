import fs from 'node:fs';
import path from 'node:path';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { expect } from '@playwright/test';
import type {
  Application, AuthProfile, E2ETest, Locator as LocatorSpec, Step, StepDetail, StepResult,
} from '../shared/schema.ts';
import { STEP_LABELS, summarizeStep } from '../shared/schema.ts';
import { interpolate, resolveBaseUrl, sanitize, type VariableContext } from './variables.ts';

export interface EngineRunParams {
  test: E2ETest;
  application: Application;
  auth?: AuthProfile | null;
  /** Decrypted passwords, injected only at run time. */
  basicPassword?: string;
  /** Website form username; falls back to auth.username when not set. */
  formUsername?: string;
  formPassword?: string;
  secrets: Record<string, string>;
  flows: Record<string, E2ETest>;
  artifactDir: string;
  onLog?: (line: string) => void;
  signal?: AbortSignal;
  attempt?: number;
  /** Capture a screenshot and observed details after every step (opt-in detailed report). */
  detailed?: boolean;
}

export interface EngineRunResult {
  status: 'passed' | 'failed' | 'cancelled' | 'error';
  error: string | null;
  stepResults: StepResult[];
  logs: string[];
  artifacts: string[];
}

/** Parse short locator strings used in auth profile fields: "label=Email", "role=button:Sign in", or plain CSS. */
export function parseLocatorString(spec: string): LocatorSpec {
  const trimmed = spec.trim();
  if (trimmed.startsWith('label=')) return { strategy: 'label', value: trimmed.slice(6) };
  if (trimmed.startsWith('placeholder=')) return { strategy: 'placeholder', value: trimmed.slice(12) };
  if (trimmed.startsWith('text=')) return { strategy: 'text', value: trimmed.slice(5) };
  if (trimmed.startsWith('testId=') || trimmed.startsWith('testid=')) return { strategy: 'testId', value: trimmed.slice(7) };
  if (trimmed.startsWith('css=')) return { strategy: 'css', value: trimmed.slice(4) };
  if (trimmed.startsWith('xpath=')) return { strategy: 'xpath', value: trimmed.slice(6) };
  if (trimmed.startsWith('role=')) {
    const [role, ...rest] = trimmed.slice(5).split(':');
    return { strategy: 'role', value: role, name: rest.join(':') || undefined };
  }
  return { strategy: 'css', value: trimmed };
}

function toPlaywrightLocator(page: Page, spec: LocatorSpec): Locator {
  let loc: Locator;
  switch (spec.strategy) {
    case 'role':
      loc = page.getByRole(spec.value as Parameters<Page['getByRole']>[0], { name: spec.name || undefined, exact: spec.exact });
      break;
    case 'label':
      loc = page.getByLabel(spec.value, { exact: spec.exact });
      break;
    case 'placeholder':
      loc = page.getByPlaceholder(spec.value, { exact: spec.exact });
      break;
    case 'text':
      loc = page.getByText(spec.value, { exact: spec.exact });
      break;
    case 'testId':
      loc = page.getByTestId(spec.value);
      break;
    case 'title':
      loc = page.getByTitle(spec.value, { exact: spec.exact });
      break;
    case 'css':
      loc = page.locator(spec.value);
      break;
    case 'xpath':
      loc = page.locator(spec.value.startsWith('xpath=') ? spec.value : `xpath=${spec.value}`);
      break;
  }
  return spec.nth != null ? loc.nth(spec.nth) : loc;
}

async function resolveLocator(page: Page, primary: LocatorSpec, fallbacks?: LocatorSpec[]): Promise<Locator> {
  if (primary && primary.value.trim()) {
    const main = toPlaywrightLocator(page, primary);
    try {
      if (await main.count() > 0) return main;
    } catch { /* invalid locator expression, try fallbacks */ }
  }
  for (const fb of fallbacks ?? []) {
    try {
      const l = toPlaywrightLocator(page, fb);
      if (await l.count() > 0) return l;
    } catch { /* ignore */ }
  }
  return toPlaywrightLocator(page, primary);
}

export interface BrowserSessionParams {
  application: Application;
  auth?: AuthProfile | null;
  /** Decrypted passwords, injected only at run time. */
  basicPassword?: string;
  formUsername?: string;
  formPassword?: string;
  baseUrl: string;
  /** Interpolates auth URLs / success patterns (e.g. {{baseUrl}}, {{env.X}}). */
  interp: (template: string) => string;
  log: (line: string) => void;
}

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

/**
 * Launch the target browser, create an isolated context with tracing enabled,
 * answer an HTTP Basic/Digest popup when configured, and perform the website form login.
 * Shared by manual step tests and AI-driven tests. Cleans up after itself if setup fails.
 */
export async function createBrowserSession(params: BrowserSessionParams): Promise<BrowserSession> {
  const { application, auth, basicPassword, formUsername, formPassword, baseUrl, interp, log } = params;
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  try {
    const launchOpts = { headless: application.headless };
    browser = application.browser === 'firefox' ? await firefox.launch(launchOpts)
      : application.browser === 'webkit' ? await webkit.launch(launchOpts)
      : await chromium.launch(launchOpts);

    const contextOpts: Parameters<Browser['newContext']>[0] = {
      viewport: { width: application.viewportWidth, height: application.viewportHeight },
      ignoreHTTPSErrors: application.ignoreHTTPSErrors,
    };
    if (auth && (auth.type === 'basic' || auth.type === 'basic+form') && auth.username && basicPassword) {
      contextOpts.httpCredentials = { username: auth.username, password: basicPassword, send: 'always' };
      log('Auth: browser HTTP Basic/Digest credentials configured');
    }
    context = await browser.newContext(contextOpts);
    await context.tracing.start({ screenshots: true, snapshots: true });

    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') log(`[console.error] ${msg.text()}`);
    });
    page.on('pageerror', (err) => log(`[pageerror] ${err.message}`));
    page.on('requestfailed', (req) => log(`[requestfailed] ${req.method()} ${req.url()} — ${req.failure()?.errorText ?? ''}`));

    // Form login (runs after browser-level HTTP Basic/Digest if both are configured)
    if (auth && (auth.type === 'form' || auth.type === 'basic+form')) {
      const rawLogin = auth.loginUrl ? interp(auth.loginUrl) : baseUrl + '/';
      const loginUrl = /^https?:\/\//i.test(rawLogin)
        ? rawLogin
        : `${baseUrl}${rawLogin.startsWith('/') ? '' : '/'}${rawLogin}`;
      log(`Auth: form login at ${loginUrl}`);
      await page.goto(loginUrl, { waitUntil: 'load' });
      const userLoc = await resolveLocator(page, parseLocatorString(auth.userField || 'input[name="username"]'));
      await userLoc.fill(formUsername || auth.formUsername || auth.username || '');
      const passLoc = await resolveLocator(page, parseLocatorString(auth.passField || 'input[name="password"]'));
      await passLoc.fill(formPassword ?? '');
      const submit = auth.submitLocator
        ? await resolveLocator(page, auth.submitLocator)
        : await resolveLocator(page, parseLocatorString('button[type="submit"]'));
      await submit.click();
      if (auth.successUrlPattern) {
        await page.waitForURL(interp(auth.successUrlPattern), { timeout: application.defaultTimeoutMs });
      } else {
        await page.waitForLoadState('load');
      }
      log('Auth: form login completed');
    }

    return { browser, context, page };
  } catch (err) {
    try { await context?.close(); } catch { /* ignore */ }
    try { await browser?.close(); } catch { /* ignore */ }
    throw err;
  }
}

export async function runTest(params: EngineRunParams): Promise<EngineRunResult> {
  const { test, application, auth, basicPassword, formUsername, formPassword, secrets, flows, artifactDir, onLog, signal } = params;
  const detailed = params.detailed === true;
  fs.mkdirSync(artifactDir, { recursive: true });

  const logs: string[] = [];
  const stepResults: StepResult[] = [];
  const artifacts: string[] = [];
  const secretValues = [
    ...Object.values(secrets),
    ...(basicPassword ? [basicPassword] : []),
    ...(formPassword ? [formPassword] : []),
  ].filter(Boolean);

  const log = (line: string) => {
    const cleaned = sanitize(line, secretValues);
    logs.push(cleaned);
    onLog?.(cleaned);
  };

  const ctx: VariableContext = {
    baseUrl: resolveBaseUrl(application.baseUrl, {
      env: application.env ?? {},
      secrets,
      vars: { ...(test.variables ?? {}) },
      steps: {},
    }),
    env: application.env ?? {},
    secrets,
    vars: { ...(test.variables ?? {}) },
    steps: {},
  };

  const t = (template: string) => interpolate(template, ctx).value;
  const interp = (template: string) => interpolate(template, ctx);

  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  const tracePath = path.join(artifactDir, 'trace.zip');
  let tracingStarted = false;
  let failed = false;
  /** Set when any step fails, even if `continueOnError` lets the run proceed. */
  let anyStepFailed = false;
  let fatalError: string | null = null;

  const abortCheck = () => {
    if (signal?.aborted) throw new Error('__CANCELLED__');
  };

  const screenshot = async (name: string): Promise<string | undefined> => {
    if (!context) return undefined;
    try {
      const file = path.join(artifactDir, `${name}.png`);
      await context.pages()[0]?.screenshot({ path: file, fullPage: false, animations: 'disabled' });
      artifacts.push(path.basename(file));
      return path.basename(file);
    } catch {
      return undefined;
    }
  };

  /** Read URL/title/visible page text after a step, with secrets redacted. Only used in detailed mode. */
  const capturePageInfo = async (page: Page): Promise<StepDetail> => {
    try {
      const text = await page.evaluate(() => {
        const root = (document.querySelector('main') || document.body) as HTMLElement | null;
        return String(root?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 2500);
      }).catch(() => '');
      return {
        url: sanitize(page.url(), secretValues).slice(0, 500),
        title: sanitize(await page.title().catch(() => ''), secretValues).slice(0, 300),
        pageText: sanitize(text, secretValues),
      };
    } catch {
      return {};
    }
  };

  const executeSteps = async (steps: Step[], prefix = ''): Promise<void> => {
    const page = context!.pages()[0] ?? await context!.newPage();
    page.setDefaultTimeout(application.defaultTimeoutMs);

    for (const step of steps) {
      abortCheck();
      const stepId = prefix ? `${prefix}:${step.id}` : step.id;
      const start = Date.now();
      const description = sanitize(step.description || `${STEP_LABELS[step.type]} · ${summarizeStep(step)}`, secretValues);
      log(`▶ ${description}`);
      const details: StepDetail = {};
      let readObserved: (() => Promise<string>) | undefined;

      try {
        const stepTimeout = step.timeoutMs ?? application.defaultTimeoutMs;
        page.setDefaultTimeout(stepTimeout);
        // Web-first assertions default to 5s unless configured — honour the step/app timeout instead.
        const exp = expect.configure({ timeout: stepTimeout });

        switch (step.type) {
          case 'navigate': {
            const { value } = interp(step.url);
            details.expected = sanitize(value, secretValues).slice(0, 500);
            await page.goto(value, { waitUntil: step.waitUntil ?? 'load' });
            readObserved = async () => page.url();
            break;
          }
          case 'click': {
            const l = await resolveLocator(page, step.locator, step.fallbacks);
            await l.click({ button: step.button ?? 'left', force: step.force });
            break;
          }
          case 'fill': {
            const l = await resolveLocator(page, step.locator, step.fallbacks);
            const value = t(step.value);
            details.data = { value: sanitize(value, secretValues).slice(0, 500) };
            await l.fill(value);
            break;
          }
          case 'selectOption': {
            const l = await resolveLocator(page, step.locator, step.fallbacks);
            const value = t(step.value);
            details.data = { value: sanitize(value, secretValues).slice(0, 500) };
            await l.selectOption(value);
            break;
          }
          case 'check': {
            const l = await resolveLocator(page, step.locator, step.fallbacks);
            details.data = { action: step.checked ? 'check' : 'uncheck' };
            if (step.checked) await l.check(); else await l.uncheck();
            break;
          }
          case 'press': {
            details.data = { key: step.key };
            if (step.locator && step.locator.value) {
              const l = await resolveLocator(page, step.locator, step.fallbacks);
              await l.press(step.key);
            } else {
              await page.keyboard.press(step.key);
            }
            break;
          }
          case 'waitFor': {
            details.expected = step.value ? sanitize(t(step.value), secretValues).slice(0, 500) : step.expectation;
            if (step.locator && step.locator.value) {
              const l = await resolveLocator(page, step.locator, step.fallbacks);
              const state = step.expectation === 'hidden' ? 'hidden'
                : step.expectation === 'enabled' ? 'visible'
                : step.expectation === 'disabled' ? 'visible' : 'visible';
              await l.waitFor({ state, timeout: step.timeoutMs ?? application.defaultTimeoutMs });
              if (step.expectation === 'enabled') await exp(l).toBeEnabled();
              if (step.expectation === 'disabled') await exp(l).toBeDisabled();
              if (step.expectation === 'text' && step.value != null) await exp(l).toContainText(t(step.value));
              readObserved = async () => {
                const count = await l.count();
                if (step.expectation === 'text') return (await l.innerText({ timeout: 500 })).trim().slice(0, 1500);
                return `${step.expectation} (${count} match${count === 1 ? '' : 'es'})`;
              };
            } else if (step.expectation === 'url') {
              await page.waitForURL(t(step.value ?? ''), { timeout: step.timeoutMs ?? application.defaultTimeoutMs });
              readObserved = async () => page.url();
            } else {
              await page.waitForLoadState('load');
              readObserved = async () => page.url();
            }
            break;
          }
          case 'assert': {
            const expected = t(step.expected);
            details.expected = sanitize(expected, secretValues).slice(0, 1500);
            const loc = step.locator && step.locator.value ? await resolveLocator(page, step.locator, step.fallbacks) : undefined;
            const readActual = async (): Promise<string> => {
              switch (step.assertion) {
                case 'url': return page.url();
                case 'visible': {
                  const count = loc ? await loc.count() : 0;
                  const text = loc && count > 0 ? (await loc.first().innerText({ timeout: 500 }).catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 800) : '';
                  return `visible (${count} match${count === 1 ? '' : 'es'})${text ? `: ${text}` : ''}`;
                }
                case 'hidden': {
                  const count = loc ? await loc.count() : 0;
                  return `hidden (${count} match${count === 1 ? '' : 'es'})`;
                }
                case 'enabled': return 'enabled';
                case 'text':
                case 'containsText': {
                  const text = await loc!.innerText({ timeout: 500 }).catch(async () => (await loc!.textContent({ timeout: 500 })) ?? '');
                  return text.replace(/\s+/g, ' ').trim().slice(0, 1500);
                }
                case 'value': return (await loc!.inputValue({ timeout: 500 })).slice(0, 1500);
                case 'attribute': return String((await loc!.getAttribute(step.attribute ?? 'value', { timeout: 500 })) ?? '');
                case 'count': return String(await toPlaywrightLocator(page, step.locator!).count());
              }
            };
            readObserved = readActual;
            switch (step.assertion) {
              case 'url': await exp(page).toHaveURL(expected); break;
              case 'visible': await exp(loc!).toBeVisible(); break;
              case 'hidden': {
                const l = await resolveLocator(page, step.locator!, step.fallbacks);
                await exp(l).toBeHidden();
                break;
              }
              case 'enabled': {
                const l = await resolveLocator(page, step.locator!, step.fallbacks);
                await exp(l).toBeEnabled();
                break;
              }
              case 'text': {
                const l = await resolveLocator(page, step.locator!, step.fallbacks);
                await exp(l).toHaveText(expected);
                break;
              }
              case 'containsText': {
                const l = await resolveLocator(page, step.locator!, step.fallbacks);
                await exp(l).toContainText(expected);
                break;
              }
              case 'value': {
                const l = await resolveLocator(page, step.locator!, step.fallbacks);
                await exp(l).toHaveValue(expected);
                break;
              }
              case 'attribute': {
                const l = await resolveLocator(page, step.locator!, step.fallbacks);
                await exp(l).toHaveAttribute(step.attribute ?? 'value', expected);
                break;
              }
              case 'count': {
                const l = toPlaywrightLocator(page, step.locator!);
                await exp(l).toHaveCount(Number(expected));
                break;
              }
            }
            break;
          }
          case 'extract': {
            const l = await resolveLocator(page, step.locator, step.fallbacks);
            let value = '';
            if (step.extract === 'text') value = (await l.textContent()) ?? '';
            else if (step.extract === 'value') value = await l.inputValue();
            else value = (await l.getAttribute(step.attribute ?? 'value')) ?? '';
            ctx.vars[step.variable] = value.trim();
            ctx.steps[step.id] = value.trim();
            details.data = {
              variable: step.variable,
              source: step.extract,
              value: sanitize(value.trim(), secretValues).slice(0, 1500),
            };
            readObserved = async () => value.trim();
            break;
          }
          case 'setVariable': {
            const value = t(step.value);
            ctx.vars[step.name] = value;
            details.data = { variable: step.name, value: sanitize(value, secretValues).slice(0, 1500) };
            readObserved = async () => value;
            break;
          }
          case 'screenshot': {
            const safeName = (step.name ? t(step.name) : `step-${stepResults.length + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
            const file = path.join(artifactDir, `${safeName}.png`);
            await page.screenshot({ path: file, fullPage: Boolean(step.fullPage), animations: 'disabled' });
            artifacts.push(path.basename(file));
            details.data = { name: path.basename(file), fullPage: String(Boolean(step.fullPage)) };
            details.observed = `Saved ${path.basename(file)}`;
            break;
          }
          case 'wait': {
            details.data = { ms: String(step.ms) };
            await page.waitForTimeout(step.ms);
            break;
          }
          case 'subFlow': {
            const flow = flows[step.testId];
            if (!flow) throw new Error(`Flow not found: ${step.testId}`);
            details.data = { flow: flow.name };
            log(`  ↳ flow: ${flow.name}`);
            await executeSteps(flow.steps, `${prefix}${step.id}`);
            break;
          }
          case 'apiRequest': {
            const url = t(step.url);
            const headers = Object.fromEntries(Object.entries(step.headers ?? {}).map(([k, v]) => [k, t(v)]));
            const res = await context!.request.fetch(url, {
              method: step.method,
              headers,
              data: step.body ? t(step.body) : undefined,
            });
            const bodyText = await res.text();
            ctx.steps[step.id] = bodyText;
            const expectedStatus = step.expectStatus != null ? String(step.expectStatus) : '2xx/3xx (ok)';
            const statusOk = step.expectStatus != null ? res.status() === step.expectStatus : res.ok();
            details.expected = expectedStatus;
            details.observed = `HTTP ${res.status()}`;
            details.checks = [{ label: 'HTTP status', expected: expectedStatus, actual: String(res.status()), passed: statusOk }];
            details.data = {
              method: step.method,
              url: sanitize(url, secretValues).slice(0, 500),
              requestBody: sanitize(step.body ? t(step.body) : '', secretValues).slice(0, 2000),
              responseBody: sanitize(bodyText, secretValues).slice(0, 3000),
            };
            if (step.expectStatus != null) expect(res.status()).toBe(step.expectStatus);
            else expect(res.ok()).toBeTruthy();
            break;
          }
        }

        let observed: string | undefined;
        if (readObserved) {
          try { observed = sanitize(await readObserved(), secretValues).slice(0, 2000); } catch { /* evidence is best-effort */ }
          if (observed !== undefined) {
            details.observed = observed;
            if (step.type === 'assert') {
              details.checks = [{ label: step.assertion, expected: details.expected, actual: observed, passed: true }];
            } else if (step.type === 'waitFor' && !details.checks) {
              details.checks = [{ label: `waitFor:${step.expectation}`, expected: details.expected, actual: observed, passed: true }];
            }
          }
        }
        if (detailed) {
          const info = await capturePageInfo(page);
          details.url = info.url;
          details.title = info.title;
          details.pageText = info.pageText;
        }
        const passedShot = detailed ? await screenshot(`step-${stepResults.length + 1}`) : undefined;

        stepResults.push({
          stepId, type: step.type, description, status: 'passed',
          durationMs: Date.now() - start,
          screenshot: passedShot,
          variables: Object.keys(ctx.vars).length ? { ...ctx.vars } : undefined,
          ...(detailed ? { details } : {}),
        });
        log(`  ✓ ${Date.now() - start}ms`);
      } catch (err) {
        const isCancelled = err instanceof Error && err.message.includes('__CANCELLED__');
        let message = isCancelled ? 'Run cancelled' : sanitize(err instanceof Error ? err.message : String(err), secretValues);
        if (message.length > 2000) message = message.slice(0, 2000) + '…';
        if (detailed) {
          if (readObserved) {
            try {
              const observed = sanitize(await readObserved(), secretValues).slice(0, 2000);
              details.observed = observed;
              details.checks = [{
                label: step.type === 'assert' ? step.assertion : step.type,
                expected: details.expected, actual: observed, passed: false,
              }];
            } catch { /* best-effort */ }
          }
          const info = await capturePageInfo(page).catch(() => ({} as StepDetail));
          details.url = info.url;
          details.title = info.title;
          details.pageText = info.pageText;
        }
        const shot = await screenshot(`fail-${stepResults.length + 1}`);
        stepResults.push({
          stepId, type: step.type, description, status: isCancelled ? 'skipped' : 'failed',
          durationMs: Date.now() - start, error: message, screenshot: shot,
          ...(detailed ? { details } : {}),
        });
        log(`  ✗ ${message}`);
        anyStepFailed = true;
        if (!step.continueOnError) {
          failed = !isCancelled;
          fatalError = isCancelled ? 'Run cancelled' : `${description}: ${message}`;
          return;
        }
        if (!fatalError && !isCancelled) fatalError = `${description}: ${message}`;
      }
    }
  };

  try {
    const session = await createBrowserSession({
      application, auth, basicPassword, formUsername, formPassword,
      baseUrl: ctx.baseUrl, interp: (tpl) => interp(tpl).value, log,
    });
    browser = session.browser;
    context = session.context;
    tracingStarted = true;

    // Optional reusable setup flow configured on the application
    if (application.setupTestId && flows[application.setupTestId]) {
      log(`Setup flow: ${flows[application.setupTestId].name}`);
      await executeSteps(flows[application.setupTestId].steps, 'setup');
    }

    if (!failed) await executeSteps(test.steps);
  } catch (err) {
    failed = true;
    fatalError = sanitize(err instanceof Error ? err.message : String(err), secretValues);
    log(`✗ ${fatalError}`);
    await screenshot('fatal-error');
  } finally {
    if (context && tracingStarted) {
      try {
        await context.tracing.stop({ path: tracePath });
        if ((failed || anyStepFailed) && fs.existsSync(tracePath)) artifacts.push('trace.zip');
        else fs.rmSync(tracePath, { force: true });
      } catch { /* ignore */ }
    }
    try { await context?.close(); } catch { /* ignore */ }
    try { await browser?.close(); } catch { /* ignore */ }
  }

  return {
    status: signal?.aborted ? 'cancelled' : (failed || anyStepFailed) ? 'failed' : 'passed',
    error: fatalError,
    stepResults,
    logs,
    artifacts,
  };
}
