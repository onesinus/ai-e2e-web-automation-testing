# E2E Tester — Local Automation Workbench

A local-first, **application-agnostic E2E testing tool** for web apps. Define applications (URL, auth, secrets), build tests visually as portable step definitions, and run them in real browsers with full step logs, screenshots and Playwright traces — all from a web UI running on your machine.

- **Visual step builder** — 14 step types, resilient locator builder with fallback chains, variables & data extraction, reusable flows.
- **Real auth support** — browser Basic/Digest sign-in popup (`httpCredentials`) and/or website login form, with separate credentials per layer.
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

Chromium is installed with Playwright. For Firefox/WebKit targets run `npx playwright install firefox webkit`.

## Core concepts

| Concept | What it is |
|---|---|
| **Application** | A target: base URL, browser, viewport, timeouts, env vars, auth profile, optional setup flow. Tests reference an application, so the same steps work across different apps/environments. |
| **Auth profile** | How to sign in: `none`, `basic` (browser popup), `form` (website login), or `basic+form` (both layers). Credentials can differ between the popup and the form. |
| **Secret** | Per-application encrypted key/value, referenced as `{{secrets.KEY}}`. Write-only. |
| **Test** | An ordered list of steps bound to an application. Saved as JSON-compatible data, versioned on every save. |
| **Flow** | A reusable test marked `isFlow` (e.g. login). Run inside tests with a **Run flow** step or configured as an app's *setup flow*. |
| **Run** | One execution: snapshot of the test at run time, step results, logs, artifacts. Supports retries and cancellation. |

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
- **Artifacts** live in `data/artifacts/<runId>/`: screenshots from *Screenshot* steps, failure screenshots (`fail-<n>.png`, `fatal-error.png`), and `trace.zip` when a run fails.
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
- `GET/PUT /settings`

## Project layout

```
src/
  shared/schema.ts     Zod schemas + TS types: steps, tests, apps, auth, runs (single source of truth)
  engine/
    runner.ts          Playwright executor: auth, locators, steps, assertions, artifacts, redaction
    variables.ts       {{variable}} interpolation & secret sanitisation
  server/
    index.ts           Fastify API + static UI + first-run seed
    db.ts              node:sqlite schema, migrations, row mappers
    vault.ts           DPAPI / AES-GCM encryption for passwords & secrets
    runner-worker.ts   Isolated child process that executes one run
  scheduler.ts         Queue, concurrency limit, cancellation, retries hand-off
web/src/
  App.tsx, api.ts, styles.css
  components/          UI primitives, StepEditor (visual step builder)
  pages/               Runs, RunDetail, Tests, TestEditor, Applications, Auth & Secrets, Settings
scripts/
  smoke.ts             End-to-end verification of the tool against a local mock app
  ensure-web.mjs       Builds the UI on first `npm start`
data/                  Runtime data (SQLite DB + artifacts) — git-ignored, safe to delete to reset
```

## Security notes

- Server binds to `127.0.0.1` only.
- Passwords, secrets and the optional LLM API key are encrypted at rest: Windows DPAPI (CurrentUser) via PowerShell, falling back to AES-256-GCM with a key in `%APPDATA%/e2e-tester/vault.key`. Decryption happens only inside the worker process.
- Secrets are write-only via the UI/API and redacted from logs and errors. They are still typed into the page (that is the point of a login) — avoid storing secrets in traces by not echoing them into assertions.
- HTML-exported runs may contain screenshots of your app; treat `data/artifacts` accordingly.

## Troubleshooting

- **Port 4173 in use** — stop the other process or set `PORT=4180 npm start`.
- **Firefox/WebKit tests fail to launch** — `npx playwright install firefox webkit`.
- **Form login times out** — verify the *URL after login* pattern and the username/password/submit locators; open the trace from the failed run to see what the page showed.
- **Reset everything** — stop the server and delete the `data/` folder (DB + artifacts); the demo app/test are re-seeded on next start.

## Roadmap

- **Phase 1**: record mode, suite runs & scheduling, notifications (Slack/webhook/email), test data fixtures with setup/teardown hooks, visual regression, JSON import UI.
- **Phase 2 (scaffolded)**: natural-language authoring — bring your own LLM key (settings already store provider/model/key encrypted), inspect the live page's accessibility snapshot, generate schema-validated steps for review in the visual builder, and locator self-healing suggestions on failure. AI compiles to deterministic steps; runs never call an LLM.
- **Phase 3**: headless CLI for CI (`e2e run <test>`), Docker workers, team mode with RBAC.
