# E2E Tester — Local Automation Workbench

A local-first, **application-agnostic E2E testing tool** for web apps. Define applications (URL, auth, secrets), then create tests either as portable visual step definitions or as plain-English prompts that an LLM drives dynamically in a real browser — with full step logs, screenshots and Playwright traces, all from a web UI running on your machine.

- **Two test modes** — **Manual tests** built with the visual step builder (deterministic, 14 step types), or **AI prompt tests** where an LLM observes the live page and drives the browser dynamically from a plain-English goal on every run.
- **Visual step builder** — resilient locator builder with fallback chains, variables & data extraction, reusable flows.
- **AI prompt tests** — bring your own LLM key (OpenAI by default; Anthropic and any OpenAI-compatible endpoint supported). No selectors to write; every action is logged, with a final screenshot and a Playwright trace on failure.
- **Real auth support** — browser Basic/Digest sign-in popup (`httpCredentials`) and/or website login form, with separate credentials per layer. AI tests reuse the same auth profiles before the agent starts.
- **Isolated runner** — every run executes in its own worker process and fresh browser context. Queued, cancellable, retryable.
- **Debuggable by default** — per-step timings, failure screenshots, secrets redacted from logs, and a one-click Playwright Trace Viewer on failure.
- **Secrets vault** — credentials encrypted at rest (Windows DPAPI, or AES-256-GCM with a local key elsewhere), write-only, never returned by the API.

## Quick start

Requirements: **Node.js 22.5+** (uses the built-in `node:sqlite`; developed on Node 24), npm, and internet access once to install.

```powershell
npm install
npm start
```

Open **http://127.0.0.1:4173**. The first start seeds a demo application (`example.com`) and a demo test so you can press **Run** immediately.

- `npm start` — production mode: API + built web UI on `http://127.0.0.1:4173` (builds the UI once if `dist/web` is missing).
- `npm run dev` — development mode: API with watch on `:4173`, Vite dev server with hot reload on `http://localhost:5173` (proxies `/api`).
- `npm run build` — typecheck + build the web UI into `dist/web`.
- `npm run test:smoke` — with the server running, starts a local mock app protected by an HTTP Basic popup **and** a login form, then verifies auth, sub-flows, assertions, extraction, API requests, secret redaction, failure screenshots and traces.
- `npm run test:ai` — self-contained (starts its own API server on `:4188` with a throw-away database, a mock target site and a mock LLM): verifies the default OpenAI settings, settings/connection-test endpoints, AI prompt tests end to end (success, goal-not-achieved failure, step budget, malformed-reply recovery), live progress, secret isolation, prompt variables, both LLM wire protocols and manual-mode regression. It never touches your real `data/` folder or settings.

Chromium is installed with Playwright. For Firefox/WebKit targets run `npx playwright install firefox webkit`.

## Core concepts

| Concept | What it is |
|---|---|
| **Application** | A target: base URL, browser, viewport, timeouts, env vars, auth profile, optional setup flow. Tests reference an application, so the same steps work across different apps/environments. |
| **Auth profile** | How to sign in: `none`, `basic` (browser popup), `form` (website login), or `basic+form` (both layers). Credentials can differ between the popup and the form. |
| **Secret** | Per-application encrypted key/value, referenced as `{{secrets.KEY}}`. Write-only. |
| **Test** | Bound to an application and saved as JSON-compatible data, versioned on every save. `mode: "manual"` holds an ordered list of steps; `mode: "ai"` holds a plain-English goal prompt, a `maxSteps` action budget and an overall timeout. |
| **Flow** | A reusable manual test marked `isFlow` (e.g. login). Run inside tests with a **Run flow** step or configured as an app's *setup flow*. |
| **Run** | One execution: snapshot of the test at run time, step results (or AI agent actions), logs, artifacts. Supports retries and cancellation. |

## Two ways to test

Create either kind from **Tests → New test**; both appear in the same list, share applications/auth/secrets, run through the same queue and show up in the same run history.

### 1. Manual tests (deterministic)

You compose the steps yourself in the visual builder. The runner replays them exactly, so manual tests are fast, cheap and fully repeatable — ideal for regression checks, CI and reusable login flows. Details of every step type and locator strategy are below.

### 2. AI prompt tests (dynamic, LLM-driven)

You write a goal in plain English, e.g. *“Open the Profile page, set the display name to QA Bot, click Save, and verify the page confirms it was saved.”* On every run:

1. The worker starts a fresh browser session and signs in using the application's auth profile (Basic/Digest popup and/or website login form), then opens the app's base URL (or stays on the post-login page if a form login just completed).
2. Before each action the runner snapshots the current viewport: URL, title, visible page text (up to 3,000 characters) and every visible interactive element (links, buttons, inputs, selects, checkboxes, ARIA widgets) with short-lived refs `e1, e2, …`. It sends the goal, previous actions and this snapshot to the LLM.
3. The LLM replies with **one** JSON action: `click`, `fill`, `select`, `check`, `press`, `navigate`, `scroll`, `wait` or `finish`. The runner executes it and loops.
4. To pass, the model must call `finish` with `passed: true` and a summary of the proof it saw in the latest observation. A goal that is not met, or that it cannot complete, ends as failed with the model's reason. Using all `maxSteps` actions without finishing is also a failure; the overall timeout (`timeoutMs`) bounds the whole run.

**What you get in a run:** each action is a step result with timing and its “Plan” line; logs show the goal, provider/model, actions, failures and final proof, flushed live while the agent works. A passing run saves `ai-final.png`; a failing run saves `ai-fail.png` (or `fatal-error.png`) and `trace.zip`. The browse context is isolated per run and retries start a fresh browser session.

**Configure the LLM in Settings.** OpenAI is the default: choose the model (pre-filled with `gpt-4o-mini`), paste an API key, optionally click **Test connection**. Anthropic (`claude-sonnet-4-5` pre-filled) and any OpenAI-compatible endpoint (Ollama, LM Studio, gateways) are supported — for compatible endpoints set the base URL such as `http://localhost:11434/v1` and the model name; the API key is optional for local endpoints. The key is encrypted at rest and decrypted only inside the run worker.

**Variables in prompts:** `{{baseUrl}}`, `{{env.NAME}}` and test variables are interpolated before the prompt is sent. `{{secrets.NAME}}` is intentionally **not** available to prompts — vault secrets, auth passwords and API keys never go to the LLM.

**Limits to know about:** the snapshot covers the top-level document (same-origin/cross-origin iframes and shadow DOM controls are not listed as elements, though their text may appear); only elements intersecting the current viewport are listed, so the AI may need to scroll; it reasons from text, not pixels. AI tests are dynamic, so results can vary slightly between runs and consume LLM tokens. For exact, repeatable assertions prefer a manual test. Application *setup flows* run for manual tests only — AI tests sign in through the auth profile.

## How authentication works

The sign-in sequence runs **before** your test steps:

1. **Browser popup (HTTP Basic/Digest)** — Playwright answers the native browser dialog automatically via `httpCredentials`, so it works headless with no popup to click. Credentials are sent with every request from the test's browser context.
2. **Website login form** — the runner opens the login page (relative to `baseUrl` or absolute), fills the username/password fields, clicks submit, then waits for the *URL after login* pattern (glob like `**/dashboard` or `/regex/`). When no separate form credentials are set, the popup credentials are reused.

Form field locators accept a compact syntax: `label=Username`, `placeholder=Email`, `text=Sign in`, `testId=submit`, `css=#user`, or plain CSS (`#user`). The submit locator accepts `role=button:Sign in` for ARIA role + accessible name.

If a form login times out, the run fails with the Playwright error and a trace/screenshot; check the *URL after login* pattern and the field locators.

## Step types

| Step | Purpose | Key fields |
|---|---|---|
| **Navigate** | Open a URL | `url` (use `{{baseUrl}}/path`), `waitUntil` |
| **Click** | Click an element | `locator`, `fallbacks`, `button`, `force` |
| **Fill input** | Type into an input | `locator`, `value` |
| **Select option** | Choose in a `<select>` | `locator`, `value` |
| **Check / uncheck** | Toggle a checkbox | `locator`, `checked` |
| **Press key** | Keyboard press on page or element | `key`, optional `locator` |
| **Wait for** | Wait for visible/hidden/enabled/disabled/text/url | `expectation`, `locator`, `value` |
| **Assert** | Web-first assertion: visible, hidden, enabled, exact text, contains text, input value, attribute, URL, count | `assertion`, `locator`, `expected`, `attribute` |
| **Extract value** | Save text/value/attribute into a variable | `locator`, `extract`, `variable` |
| **Set variable** | Define a variable from a template | `name`, `value` |
| **Screenshot** | Save a screenshot artifact | `name`, `fullPage` |
| **Wait (ms)** | Fixed delay (prefer *Wait for* / assertions) | `ms` |
| **Run flow** | Execute another test marked as flow in the same session | `testId` |
| **API request** | Call an endpoint with the browser context's cookies/auth | `method`, `url`, `expectStatus`, `body` |

Every step also supports: `description`, `timeoutMs` (defaults to the application's step timeout), `continueOnError` (run remaining steps but still mark the run failed).

## Locators

| Strategy | Resolves to | Example |
|---|---|---|
| `role` | `getByRole(role, { name })` | role `button`, name `Sign in` |
| `label` | `getByLabel` | `Email address` |
| `placeholder` | `getByPlaceholder` | `you@example.com` |
| `text` | `getByText` | `Welcome back` |
| `testId` | `getByTestId` (`data-testid`) | `submit-button` |
| `title` | `getByTitle` | `Close dialog` |
| `css` | `locator(css)` | `#login-form input[name="user"]` |
| `xpath` | `locator('xpath=…')` | `//button[@id="submit"]` |

**Fallback locators**: if the primary locator matches nothing, fallbacks are tried in order. Prefer ARIA role / label / test ID first and add a CSS fallback for elements you don't control. All actions and assertions auto-wait; assertions honour the step/app timeout.

## Variables

| Syntax | Source |
|---|---|
| `{{baseUrl}}` | Application base URL (no trailing slash) |
| `{{name}}` | Test variable, `Set variable` step, or `Extract value` result |
| `{{env.NAME}}` | Application environment variable |
| `{{secrets.NAME}}` | Encrypted application secret |
| `{{stepId}}` | Value extracted by an Extract step with that id |

Secret values are substituted only inside the test worker, redacted (`***`) in logs and error messages, and never stored in run records.

## Runs & artifacts

- Each run snapshots the test definition, so history stays accurate after edits (test version is shown in the report).
- **Retries**: a test with `retries: N` re-runs in a fresh browser session until it passes. Logs show each attempt.
- **Artifacts** live in `data/artifacts/<runId>/`: screenshots from *Screenshot* steps, failure screenshots (`fail-<n>.png`, `fatal-error.png`), AI final/failure screenshots (`ai-final.png`, `ai-fail.png`), and `trace.zip` when a run fails.
- **Trace Viewer**: click **Open trace viewer** on a failed run (spawns `npx playwright show-trace`), or run it manually:
  ```powershell
  npx playwright show-trace data/artifacts/<runId>/trace.zip
  ```
- Logs capture console errors, page errors and failed network requests, and lines are coloured by status.

## HTTP API (for scripts & CI)

All endpoints are under `http://127.0.0.1:4173/api`:

- `GET/POST/PUT/DELETE /applications`, `/auth-profiles`, `/secrets`, `/tests`
- `POST /tests/:id/duplicate`, `GET /tests/:id/export`, `POST /tests/import`
- `GET /runs?testId=&limit=`, `GET /runs/:id`, `POST /runs { testId }`, `POST /runs/:id/cancel`, `POST /runs/:id/open-trace`
- `GET /artifacts/:runId/:file`
- `GET/PUT /settings` — runner concurrency and LLM provider/model/base URL; the API key is write-only (`llmApiKeyConfigured` is returned instead)
- `POST /settings/test-llm` — sends a tiny test prompt using the form values plus the saved key when none is supplied (does not change saved settings)

AI tests use the same endpoints: `POST /tests` with `{ mode: "ai", prompt, maxSteps, timeoutMs, applicationId, … }`, then `POST /runs { testId }` as usual.

## Project layout

```
src/
  shared/schema.ts     Zod schemas + TS types: steps, tests, apps, auth, runs (single source of truth)
  engine/
    runner.ts          Playwright executor: auth/session, locators, steps, assertions, artifacts, redaction
    ai-runner.ts       Dynamic AI test loop: page observation, LLM decisions, actions, step budget, final proof
    llm.ts             Provider-agnostic LLM client (OpenAI, Anthropic, OpenAI-compatible) + config validation
    variables.ts       {{variable}} interpolation & secret sanitisation
  server/
    index.ts           Fastify API + static UI + first-run seed
    db.ts              node:sqlite schema, migrations, row mappers (E2E_DATA_DIR overrides data/)
    vault.ts           DPAPI / AES-GCM encryption for passwords, secrets & LLM key
    runner-worker.ts   Isolated child process that executes one run (manual or AI)
  scheduler.ts         Queue, concurrency limit, cancellation, retries hand-off
web/src/
  App.tsx, api.ts, styles.css
  components/          UI primitives, StepEditor (visual step builder)
  pages/               Runs, RunDetail, Tests, TestEditor, AiTestEditor, Applications, Auth & Secrets, Settings
scripts/
  smoke.ts             End-to-end verification of manual tests against a local mock app
  smoke-ai.ts          Self-contained verification of AI prompt tests (mock target + mock LLM + throw-away server)
  ensure-web.mjs       Builds the UI on first `npm start`
data/                  Runtime data (SQLite DB + artifacts) — git-ignored, safe to delete to reset
```

## Security notes

- Server binds to `127.0.0.1` only.
- Passwords, secrets and the LLM API key are encrypted at rest: Windows DPAPI (CurrentUser) via PowerShell, falling back to AES-256-GCM with a key in `%APPDATA%/e2e-tester/vault.key`. Decryption happens only inside the worker process.
- Secrets are write-only via the UI/API and redacted from logs and errors. They are still typed into the page (that is the point of a login) — avoid storing secrets in traces by not echoing them into assertions.
- **AI tests:** auth happens before the agent starts, vault secrets are excluded from the prompt context, the LLM receives only page snapshots, the goal and action history, and the API key is sent only as an Authorization header. Page content is treated as untrusted: the system prompt tells the model to ignore instructions found in the page. The AI can still click anything visible in the page (destructive controls included if it ignores instructions), so use dedicated test accounts and review the action log of new prompts.
- HTML-exported runs may contain screenshots of your app; treat `data/artifacts` accordingly.

## Troubleshooting

- **Port 4173 in use** — stop the other process or set `PORT=4180 npm start`.
- **Firefox/WebKit tests fail to launch** — `npx playwright install firefox webkit`.
- **Form login times out** — verify the *URL after login* pattern and the username/password/submit locators; open the trace from the failed run to see what the page showed.
- **AI test fails immediately with “AI provider is not configured”** — add a key and model in **Settings → AI prompt tests**, then use **Test connection**. Check the provider/base URL for compatible endpoints.
- **AI test hits “Step limit reached” or fails a goal you believe is true** — make the prompt more specific (what to click and what exact text confirms success), raise *Max AI actions*, check that the confirmation is inside the first 3,000 characters of the page's visible text and in the viewport (the AI may need to scroll), and read the agent actions/logs in the run.
- **AI test errors** — verify *Test connection* in Settings; provider outages, rate limits or an invalid model name are reported in the run error and logs (API keys are redacted).
- **Reset everything** — stop the server and delete the `data/` folder (DB + artifacts); the demo app/test are re-seeded on next start.

## Roadmap

- **Phase 1**: record mode, suite runs & scheduling, notifications (Slack/webhook/email), test data fixtures with setup/teardown hooks, visual regression, JSON import UI.
- **AI enhancements**: “generate manual steps from a prompt” for review in the visual builder (so an AI-authored scenario can be frozen into a deterministic test), locator self-healing suggestions on manual failures, vision-assisted observation for canvas/iframe-heavy apps, per-test provider/model selection and token/cost reporting.
- **Phase 2 (done)**: AI prompt tests — dynamic LLM-driven browser testing with OpenAI (default), Anthropic and OpenAI-compatible endpoints.
- **Phase 3**: headless CLI for CI (`e2e run <test>`), Docker workers, team mode with RBAC.
