# AI E2E Web Automation Testing

**A local-first, app-agnostic end-to-end testing workbench for web apps: build deterministic tests visually, or describe a goal in plain English and let an LLM drive a real browser until it proves the result.**

📦 **Published on npm:** [`ai-e2e-web-automation-testing`](https://www.npmjs.com/package/ai-e2e-web-automation-testing) — install and run it in one command:

```powershell
npx ai-e2e-web-automation-testing
```

[![npm version](https://img.shields.io/npm/v/ai-e2e-web-automation-testing?logo=npm&logoColor=white)](https://www.npmjs.com/package/ai-e2e-web-automation-testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-5FA04E?logo=nodedotjs&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-Chromium%20%7C%20Firefox%20%7C%20WebKit-2EAD33?logo=playwright&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
[![LLM](https://img.shields.io/badge/LLM-OpenAI%20%7C%20Anthropic%20%7C%20compatible-8B5CF6?logo=openai&logoColor=white)](#configure-your-llm-provider)
![Local-first](https://img.shields.io/badge/local--first-no%20cloud%20required-D97706)

![An AI prompt test passing — agent actions, logs and the proof screenshot](docs/screenshots/run-detail.png)

> **One workbench, two ways to test.** Manual tests replay exact visual steps. AI prompt tests send the LLM a fresh snapshot of the live page before every action and let it decide what to do next — no selectors to write. Both modes share the same applications, auth profiles, encrypted secrets, run queue, retries, live logs, screenshots, Playwright traces and run history.

---

## Why this project

- **🤖 AI prompt tests (LLM-driven, dynamic)** — write a goal such as *“Apply promo code SAVE10 and verify the total is $108.00.”* On every run an LLM observes the page, picks one browser action at a time, and finishes with a pass/fail proof it actually saw. Handles forms, navigation, scrolling, selects, checkboxes and new tabs.
- **🧩 Manual tests (deterministic)** — a visual step builder with 14 step types, resilient locators with fallback chains, variables and data extraction, reusable login flows, API-request steps and assertions. Fast, repeatable, no LLM needed.
- **🔑 Bring your own LLM key** — **OpenAI is the default** (model `gpt-4o-mini` works out of the box), with Anthropic and any OpenAI-compatible endpoint (Ollama, LM Studio, OpenRouter, gateways) supported. One key, stored encrypted, shared by your AI tests.
- **🔐 Real auth, sealed secrets** — browser Basic/Digest popups and/or website login forms with separate credentials per layer. Passwords, secrets and the LLM key are encrypted at rest and never returned by the API or sent to the LLM.
- **🏠 Local-first & private** — one Node.js server on `127.0.0.1:4173`, SQLite through Node's built-in `node:sqlite`, no Docker or external database. Your tests, page snapshots and artifacts stay on your machine; only the AI model request leaves it.
- **🔍 Debuggable by default** — every AI action and manual step is recorded with timing. Live logs stream while the run is in progress; passing AI runs keep a final proof screenshot, failing runs keep a failure screenshot and a Playwright trace you can open in one click.
- **⚙️ Built for real test suites** — isolated worker processes, per-run browser contexts, concurrency limit, queued runs, automatic retries, cancellation, flows and setup steps.

---

## Quick start

**Install from npm:** https://www.npmjs.com/package/ai-e2e-web-automation-testing

Requires **Node.js 22.13+** (uses the built-in `node:sqlite`; developed on Node 24). No Docker, no database server, no global install.

```powershell
npx ai-e2e-web-automation-testing
```

Then open **http://127.0.0.1:4173**.

- **First run** downloads Playwright's Chromium once (about 150 MB) if it isn't already in your Playwright cache, then starts the app. The first start seeds a demo application (`example.com`) and a demo manual test, so you can press **Run** straight away.
- **Your data lives outside the package** in `~/.ai-e2e-web-automation-testing/data` (`%USERPROFILE%\.ai-e2e-web-automation-testing\data` on Windows) — SQLite database plus artifacts — so every new `npx` version reuses your applications, tests and secrets. Set `E2E_DATA_DIR` to move it, `PORT` to change the port, `HOST` to change the bind address, or `E2E_SKIP_BROWSER_INSTALL=1` to skip the browser check.
- Prefer a permanent command? `npm install -g ai-e2e-web-automation-testing` gives you the same `ai-e2e-web-automation-testing` command.
- Without npm, you can also run straight from GitHub: `npx github:onesinus/ai-e2e-web-automation-testing` (builds the UI from source on first run).

To try an **AI prompt test**:

1. In **Tests → New test**, pick **AI prompt test**, choose your application and describe the goal in plain English.
2. Open **Settings → AI prompt tests** and paste your OpenAI API key (the model is pre-filled with `gpt-4o-mini`), or switch to Anthropic / an OpenAI-compatible endpoint. Click **Test connection** to verify.
3. Back in the test editor, press **Run with AI** and watch the actions and logs arrive live.

### Run from source (contributing)

```powershell
git clone https://github.com/onesinus/ai-e2e-web-automation-testing.git
cd ai-e2e-web-automation-testing
npm install
npm start
```

Running from the repo keeps data in `./data/` as before.

### Run with Docker on a VPS

**Prebuilt image from Docker Hub** (published automatically by `.github/workflows/publish.yml` on every push to `main` and on `v*` tags):

```bash
docker run -d \
  --name ai-e2e-tester \
  --restart unless-stopped \
  -p 127.0.0.1:4173:4173 \
  -v e2e-data:/data \
  --shm-size=1gb \
  <your-dockerhub-username>/ai-e2e-web-automation-testing:latest
```

Replace `<your-dockerhub-username>` with the Docker Hub account that owns the image. Binding to `127.0.0.1` keeps the app private; use an SSH tunnel or an authenticated reverse proxy to reach it (see the security note below).

**Or build locally** — clone the repo and start it with Docker Compose — no Node.js or Playwright setup on the host is needed (the image includes Node 24, Chromium and its system libraries):

```bash
git clone https://github.com/onesinus/ai-e2e-web-automation-testing.git
cd ai-e2e-web-automation-testing
docker compose up -d --build
```

Then open `http://<your-vps-ip>:4173`. The first build takes a few minutes because it downloads Chromium.

- **Logs:** `docker compose logs -f`
- **Stop:** `docker compose down` (your data stays in the `e2e-data` Docker volume; `docker compose down -v` deletes it)
- **Update:** `git pull && docker compose up -d --build`
- **Data:** SQLite database, artifacts and the vault key (`vault.key`, used to decrypt saved secrets/API keys) are all kept in the `/data` volume, so restarts and image rebuilds keep your tests and settings.
- **Port:** edit the `ports:` mapping in `docker-compose.yml` (e.g. `"127.0.0.1:4180:4173"`).

> **Security:** the app has **no login screen** and it can drive a browser and decrypt stored secrets. Do not expose port 4173 to the public internet without protection. Either bind the port to localhost in `docker-compose.yml` (`"127.0.0.1:4173:4173"`) and access it through an SSH tunnel (`ssh -L 4173:127.0.0.1:4173 user@vps`), or put it behind a reverse proxy (Caddy/Nginx) with HTTPS and basic auth, and restrict the port in your VPS firewall. Inside the container the app still binds `HOST=0.0.0.0` so the published port works.
>
> Only Chromium is installed in the image. To test Firefox/WebKit too, add them to the `playwright install` step in `Dockerfile` (e.g. `... install --with-deps chromium firefox webkit`).

**Publishing releases:** the **Publish** workflow (`.github/workflows/publish.yml`) deploys to both platforms on `v*` tags (and manually via workflow dispatch):
- **Docker Hub** — runs on every push to `main` and on `v*` tags. Needs repository secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a Docker Hub access token with read/write permission). Pushes `docker.io/<DOCKERHUB_USERNAME>/ai-e2e-web-automation-testing` with `latest`, version and `sha-*` tags.
- **npm** — runs on `v*` tags (or manually). Needs repository secret `NPM_TOKEN` (an npm granular/automation token with publish access) and publishes `ai-e2e-web-automation-testing` with provenance.

### Scripts

| Command | What it does |
|---|---|
| `npx ai-e2e-web-automation-testing` | Run the published app (no clone needed): API + web UI on `http://127.0.0.1:4173`. |
| `npm start` | From a source checkout: API + built web UI on `http://127.0.0.1:4173` (builds the UI once if `dist/web` is missing). Set `PORT` to change the port, `E2E_DATA_DIR` to move the data folder. |
| `npm run dev` | Development mode: API with watch on `:4173`, Vite dev server with hot reload on `http://localhost:5173` (proxies `/api`). |
| `npm run build` | Typecheck + build the web UI into `dist/web`. |
| `npm run test:ai` | Self-contained end-to-end check of AI prompt tests: starts its own server on `:4188` with a throw-away database, a mock target site and a mock LLM. Covers default OpenAI settings, settings/connection endpoints, passing and failing AI runs, step budget, malformed-reply recovery, live progress, secret isolation, prompt variables, both LLM wire protocols and manual-mode regression. Never touches your real `data/` folder or settings. |
| `npm run test:smoke` | With your server running: starts a local mock app protected by an HTTP Basic popup **and** a login form, then verifies manual tests, auth, sub-flows, assertions, extraction, API requests, secret redaction, failure screenshots and traces. |
| `npm run docs:screenshots` | Regenerates the images in this README against a throw-away server, a mock shop and a mock LLM. |
| `npm pack` | Builds the web UI and creates the publishable npm tarball (runs the same `prepare` build used for releases). |

Chromium is installed with Playwright during `npm install`. For Firefox/WebKit targets run `npx playwright install firefox webkit`.

---

## Two ways to test

Create either kind from **Tests → New test**. Both appear in the same list and run through the same queue and run history.

![Tests list with manual tests, reusable flows and AI prompt tests](docs/screenshots/tests.png)

![New test — choose Manual test or AI prompt test](docs/screenshots/new-test.png)

### 1. AI prompt tests (LLM-driven, dynamic)

An AI test is just a **plain-English goal**, an application, a budget of actions and an optional overall timeout. The browser actions are chosen at run time, so the same test can adapt when the page changes.

```mermaid
flowchart LR
    A["Sign in with the app's auth profile"] --> B["Open the start page"]
    B --> C["Snapshot the page:<br/>URL, visible text,<br/>interactive elements e1…eN"]
    C --> D["LLM replies with<br/>one JSON action"]
    D --> E{"Which action?"}
    E -->|"click · fill · select · check<br/>press · navigate · scroll · wait"| F["Execute in Playwright"]
    F --> C
    E -->|finish| G{"passed?"}
    G -->|"true — proof observed"| H["Run passed<br/>ai-final.png"]
    G -->|"false"| I["Run failed<br/>ai-fail.png + trace.zip"]
    F -->|"element missing / action fails / reply invalid"| C
```

**What happens on every run**

1. The worker starts a fresh browser and signs in using the application's auth profile (Basic/Digest popup and/or website login form), then opens the app's base URL — or stays on the post-login page if a form login just completed.
2. Before each action the runner snapshots the current page: URL, title, scroll position, visible page text (up to 3,000 characters) and every visible interactive element (links, buttons, inputs, selects, checkboxes, ARIA widgets) tagged with short-lived refs `e1, e2, …`.
3. It sends the goal, the action history and this snapshot to the LLM and asks for **one** JSON action. The runner executes it in Playwright and loops.
4. To **pass**, the model must call `finish` with `passed: true` and a summary of the proof it saw in the latest observation. A goal that is not met, or that cannot be completed, fails with the model's reason. Using all `maxSteps` actions without finishing is also a failure, and `timeoutMs` bounds the whole run.

**Actions the AI can take**

| Action | Fields | What the runner does |
|---|---|---|
| `click` | `ref` | Clicks the element with that ref from the latest observation |
| `fill` | `ref`, `value` | Replaces the text of an input, textarea or contenteditable element (typed values are never logged) |
| `select` | `ref`, `value` | Picks a `<select>` option by value or visible label |
| `check` | `ref`, `checked?` (default `true`) | Checks or unchecks a checkbox or radio button |
| `press` | `value` (key), optional `ref` | Presses a key, e.g. `Enter`, `Tab`, `Escape` |
| `navigate` | `value` | Opens an absolute URL or a `/path` resolved against the application base URL |
| `scroll` | `value`: `down` (default) or `up` | Scrolls the viewport by 75% |
| `wait` | `value` (ms, 100–5000) | Short pause for animations or loading states |
| `finish` | `passed`, `summary` | Ends the run. `passed: true` only when the current observation proves the goal |

Refs are reassigned after every action. If an element disappears, a click fails or the model replies with something that is not a valid action, the failure is recorded, fed back in the history and the agent gets another turn (within the step budget).

**The editor**

![AI prompt test editor](docs/screenshots/ai-editor.png)

**What you get in a run**

- Every AI action is a step result with its timing, description (e.g. `Click "Add Trail Runner Pro to cart" [e6]`) and the model's one-line plan in the logs. Logs and steps are flushed to the run detail page **while the agent is working**.
- A passing run saves **`ai-final.png`** — the final proof of what the page showed. A failing run saves **`ai-fail.png`** (or `fatal-error.png` when the run crashes) and **`trace.zip`** for the Playwright Trace Viewer; traces are kept for failures only.
- Retries start a completely new browser session; cancellation stops the worker immediately.

![The final proof screenshot saved by the AI run](docs/screenshots/ai-final.png)

**Writing prompts that work**

- **Say what proves it.** Quote expected text or state the expected URL/value: *“verify the confirmation reads ‘Profile saved’ and the total is $108.00”*. The model can only pass on what it observes.
- **One goal per test.** Break long journeys into several focused AI tests (or combine AI with manual steps).
- **Mention the starting page** if the app doesn't land where you expect — use `{{baseUrl}}/path` in the prompt.
- **Never put credentials in the prompt.** Sign-in is handled by the auth profile before the agent starts. `{{secrets.NAME}}` is intentionally not available in prompts; vault secrets, auth passwords and API keys are never sent to the LLM.
- **Start small.** Most goals finish in 3–10 actions. Defaults are `maxSteps: 20` (1–50) and a 180-second timeout for AI tests; raise the budget for longer journeys, or lower it to fail fast.
- **Use a dedicated test account and review new prompts.** The agent can click anything visible, so keep it away from destructive controls in production data. The system prompt tells it not to touch destructive actions unless the goal asks, and to ignore instructions embedded in page content.

**Variables in prompts:** `{{baseUrl}}`, `{{env.NAME}}` and test variables are interpolated before the goal is sent. `{{secrets.NAME}}` stays local.

**Limits to know about**

- The snapshot covers the **top-level document**, and only elements intersecting the **current viewport** are listed (the AI can scroll to reveal more). Controls inside iframes and shadow DOM are not listed as elements, though their text may appear.
- The model reasons from **text, not pixels** — charts, canvas and purely visual changes are not understood unless they are reflected in the DOM text.
- AI tests are **dynamic**: results can vary slightly between runs and consume LLM tokens. For exact, repeatable regression checks, prefer a manual test.
- Application **setup flows run for manual tests only**; AI tests sign in through the auth profile.

### 2. Manual tests (deterministic)

You compose the steps yourself in the visual builder. The runner replays them exactly, so manual tests are fast, cheap and fully repeatable — ideal for regression checks, CI and reusable login flows.

![Manual test editor](docs/screenshots/manual-editor.png)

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

#### Locators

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

#### Variables

| Syntax | Source |
|---|---|
| `{{baseUrl}}` | Application base URL (no trailing slash) |
| `{{name}}` | Test variable, `Set variable` step, or `Extract value` result |
| `{{env.NAME}}` | Application environment variable |
| `{{secrets.NAME}}` | Encrypted application secret (manual steps only) |
| `{{stepId}}` | Value extracted by an Extract step with that id |

Secret values are substituted only inside the test worker, redacted (`***`) in logs and error messages, and never stored in run records.

---

## Configure your LLM provider

One provider/key is shared by all AI tests. Open **Settings → AI prompt tests**; manual tests never call an LLM.

![Settings — AI provider, model, key and Test connection](docs/screenshots/settings.png)

| Provider | Default base URL | Default model | API key |
|---|---|---|---|
| **OpenAI (default)** | `https://api.openai.com/v1` | `gpt-4o-mini` | Required |
| **Anthropic** | `https://api.anthropic.com` | `claude-sonnet-4-5` | Required |
| **OpenAI-compatible endpoint** | You provide it, e.g. `http://localhost:11434/v1` (Ollama) or `http://localhost:1234/v1` (LM Studio) | You provide it, e.g. `llama3.1:8b` | Optional (for local servers or gateways that need one) |

- **Model** is pre-filled with the provider's default; change it to any model your account can use.
- **Base URL** is optional for OpenAI and Anthropic (useful for Azure-style gateways or proxies) and required for OpenAI-compatible endpoints. The endpoint is derived automatically: `{base}/chat/completions` for OpenAI-style APIs and `{base}/v1/messages` for Anthropic.
- **Test connection** sends a tiny "reply OK" request using the values currently in the form plus the saved key when the key field is blank. It does not change your saved settings.
- **API key handling**: the key is encrypted at rest (Windows DPAPI, AES-256-GCM fallback), never returned by the API — settings only report `llmApiKeyConfigured` — and decrypted only inside the run worker. It is sent to the provider as an `Authorization` header (OpenAI-style) or `x-api-key` (Anthropic), never in a request body, and redacted from logs and errors.

**Ready to run** means: OpenAI/Anthropic has a saved key and a model; an OpenAI-compatible endpoint has a base URL and a model. The AI test editor shows a warning and a shortcut to Settings whenever the provider is not ready.

---

## How authentication works

The sign-in sequence runs before your test steps (manual) or before the agent starts (AI), using the application's auth profile:

1. **Browser popup (HTTP Basic/Digest)** — Playwright answers the native browser dialog automatically via `httpCredentials`, so it works headless with no popup to click. Credentials are sent with every request from the test's browser context.
2. **Website login form** — the runner opens the login page (relative to `baseUrl` or absolute), fills the username/password fields, clicks submit, then waits for the *URL after login* pattern (glob like `**/dashboard` or `/regex/`). When no separate form credentials are set, the popup credentials are reused.

Form field locators accept a compact syntax: `label=Username`, `placeholder=Email`, `text=Sign in`, `testId=submit`, `css=#user`, or plain CSS (`#user`). The submit locator accepts `role=button:Sign in` for ARIA role + accessible name.

If a form login times out, the run fails with the Playwright error and a trace/screenshot; check the *URL after login* pattern and the field locators. AI tests reuse this exact session setup, so an auth profile that works for a manual test works for an AI test too.

---

## Runs, artifacts & live progress

![Runs history with manual and AI runs](docs/screenshots/runs.png)

- Each run snapshots the test definition, so history stays accurate after edits (the test version is shown in the report). The run list and detail page label AI runs with a purple **AI** badge and show **Agent actions (n / max)** instead of Steps.
- **Live progress**: AI runs write each action and log line to the run record as they happen; the run detail page polls and shows the agent working, with a **Cancel run** button while it is active.
- **Retries**: a test with `retries: N` re-runs in a fresh browser session until it passes (or another failure status). Logs show each attempt.
- **Artifacts** live in `data/artifacts/<runId>/`:
  - manual: screenshots from *Screenshot* steps, failure screenshots (`fail-<n>.png`, `fatal-error.png`), and `trace.zip` when a run fails;
  - AI: `ai-final.png` on pass, `ai-fail.png` / `fatal-error.png` and `trace.zip` on failure.
- **Detailed report (opt-in)**: enable **Detailed report — screenshot every step & capture evidence** in a manual or AI test's settings (field `detailedReport`, default `false`), or start a one-off detailed run from the run page with **Run with details** / `POST /runs { "testId": "...", "overrides": { "detailedReport": true } }`. When enabled, every step/AI action saves its own screenshot (`step-<n>.png` / `ai-step-<n>.png`) plus structured evidence: page URL and title, visible page text, expected vs actual values for assertions and waits, extracted/set variables, API response status and body, and the AI action plan/summary. These details appear under each step in the run page and in the PDF report. It is off by default so normal runs stay fast and small.
- **Trace Viewer**: click **Open trace viewer** on a failed run (spawns `npx playwright show-trace`), or run it manually:
  ```powershell
  npx playwright show-trace data/artifacts/<runId>/trace.zip
  ```
- Logs capture console errors, page errors and failed network requests, and lines are coloured by status.
- **PDF reports**: every run has a **Download PDF report** button that produces a self-contained A4 PDF (status banner, run details, test definition or AI prompt, step timings and errors, embedded screenshots, and logs) — ready to download and share. On the **Runs** page, **Download report** exports the currently filtered run list (all / passed / failed / active) as a summary PDF with pass-rate stats. Reports are rendered on demand with the bundled Playwright Chromium, so no extra dependencies or cloud service are needed.

---

## HTTP API (for scripts & CI)

All endpoints are under `http://127.0.0.1:4173/api`:

- `GET/POST/PUT/DELETE /applications`, `/auth-profiles`, `/secrets`, `/tests`
- `POST /tests/:id/duplicate`, `GET /tests/:id/export`, `POST /tests/import`
- `GET /runs?testId=&limit=`, `GET /runs/:id`, `POST /runs { testId }`, `POST /runs/:id/cancel`, `POST /runs/:id/open-trace`
- `GET /runs/:id/report.pdf` — single-run PDF report; `GET /reports/runs.pdf?view=all|passed|failed|active&testId=&applicationId=&limit=` — run history summary PDF
- `GET /artifacts/:runId/:file`
- `GET/PUT /settings` — runner concurrency and LLM `llmProvider` / `llmModel` / `llmBaseUrl`; the API key is write-only via `llmApiKey`, and the response reports `llmApiKeyConfigured` instead
- `POST /settings/test-llm` — sends a tiny test prompt using the supplied values plus the saved key when none is supplied (does not change saved settings)

**AI tests use the same endpoints.** Create one with `POST /tests`:

```jsonc
{
  "name": "AI: apply promo code and verify cart total",
  "applicationId": "<app id>",
  "mode": "ai",
  "prompt": "Add the Trail Runner Pro to the cart, apply promo code SAVE10, and verify the total is $108.00.",
  "maxSteps": 12,        // 1–50, default 20
  "timeoutMs": 180000,   // overall budget, default 180s for AI tests (60s for manual)
  "retries": 0,
  "tags": ["ai", "checkout"],
  "detailedReport": false  // true = screenshot every action + capture observed page data
}
```

Then start it with `POST /runs { "testId": "<test id>" }` and poll `GET /runs/:id` for live steps, logs and artifacts. Add `"overrides": { "detailedReport": true }` to capture the full per-step evidence for just that run.

---

## Project layout

```
bin/
  cli.mjs              npx / global-install launcher: Node check, data folder, Chromium bootstrap, starts the server
src/
  shared/schema.ts     Zod schemas + TS types: steps, tests, apps, auth, runs (single source of truth)
  engine/
    ai-runner.ts       Dynamic AI test loop: page observation, LLM decisions, actions, step budget, final proof
    llm.ts             Provider-agnostic LLM client (OpenAI, Anthropic, OpenAI-compatible) + config validation
    runner.ts          Playwright executor: auth/session, locators, manual steps, assertions, artifacts, redaction
    variables.ts       {{variable}} interpolation & secret sanitisation
  server/
    index.ts           Fastify API + static UI + first-run seed
    db.ts              node:sqlite schema, migrations, row mappers (E2E_DATA_DIR overrides data/)
    vault.ts           DPAPI / AES-GCM encryption for passwords, secrets & LLM key
    runner-worker.ts   Isolated child process that executes one run (manual or AI) and flushes live progress
    report.ts          HTML → PDF report templates (single run + run history) rendered with Playwright Chromium
  scheduler.ts         Queue, concurrency limit, cancellation, retries hand-off
web/src/
  App.tsx, api.ts, styles.css
  components/          UI primitives, StepEditor (visual step builder)
  pages/               Runs, RunDetail, Tests, TestEditor, AiTestEditor, Applications, Auth & Secrets, Settings
scripts/
  smoke.ts             End-to-end verification of manual tests against a local mock app
  smoke-ai.ts          Self-contained verification of AI prompt tests (mock target + mock LLM + throw-away server)
  capture-screenshots.ts  Regenerates the README screenshots (mock shop + mock LLM + throw-away server)
  ensure-web.mjs       Builds the UI on first `npm start`
docs/screenshots/      Images used in this README
data/                  Runtime data when running from source (SQLite DB + artifacts) — git-ignored, safe to delete to reset
```

---

## Security notes

- Server binds to **`127.0.0.1`** only.
- Passwords, secrets and the LLM API key are encrypted at rest: Windows DPAPI (CurrentUser) via PowerShell, falling back to AES-256-GCM with a key in `%APPDATA%/e2e-tester/vault.key` (`~/.config/e2e-tester/vault.key` on macOS/Linux). Decryption happens only inside the worker process.
- Secrets are write-only via the UI/API and redacted from logs and errors. They are still typed into the page (that is the point of a login) — avoid storing secrets in traces by not echoing them into assertions.
- **AI tests:** auth happens before the agent starts; vault secrets and `{{secrets.*}}` are excluded from the prompt context; the LLM receives only page snapshots, the goal and the action history; the API key is sent only as an auth header. Page content is treated as untrusted — the system prompt tells the model to ignore instructions found in the page — but the AI can still click anything visible, so use dedicated test accounts and review the action log of new prompts. Values typed with `fill` are masked/omitted from logs (password fields are shown as `••••••` in snapshots).
- Exported runs and `data/artifacts` may contain screenshots of your app; treat them accordingly.

---

## Troubleshooting

- **Port 4173 in use** — stop the other process or set `PORT=4180` before `npm start`.
- **Firefox/WebKit tests fail to launch** — `npx playwright install firefox webkit`.
- **Form login times out** — verify the *URL after login* pattern and the username/password/submit locators; open the trace from the failed run to see what the page showed.
- **AI test fails immediately with “AI provider is not configured”** — add a key and model in **Settings → AI prompt tests**, then use **Test connection**. Check the provider/base URL for compatible endpoints.
- **AI test hits “Step limit reached” or fails a goal you believe is true** — make the prompt more specific (what to click and what exact text confirms success), raise *Max AI actions* or the overall timeout, check that the confirmation is inside the first 3,000 characters of the page's visible text and in the viewport (the AI may need to scroll), and read the agent actions/logs in the run.
- **AI test errors** — verify *Test connection* in Settings; provider outages, rate limits or an invalid model name are reported in the run error and logs (API keys are redacted).
- **Reset everything** — stop the server and delete the data folder shown in the startup banner: `data/` for a source checkout, or `~/.ai-e2e-web-automation-testing/data` (`%USERPROFILE%\.ai-e2e-web-automation-testing\data` on Windows) for `npx`/global installs. The demo app/test are re-seeded on next start.
- **`npx` seems stuck on first run** — it is probably downloading Chromium (about 150 MB); watch the console. If that fails, run `npx playwright install chromium` and start again.
- **`node:sqlite` not found / unsupported Node.js** — upgrade to Node.js 22.13+ (`node -v`).

---

## License

[MIT](LICENSE) © 2026 Onesinus Saut Parulian.

---

## Roadmap

- **Phase 1**: record mode, suite runs & scheduling, notifications (Slack/webhook/email), test data fixtures with setup/teardown hooks, visual regression, JSON import UI.
- **Phase 2 (done)**: AI prompt tests — dynamic LLM-driven browser testing with OpenAI (default), Anthropic and OpenAI-compatible endpoints.
- **AI enhancements**: “generate manual steps from a prompt” for review in the visual builder (so an AI-authored scenario can be frozen into a deterministic test), locator self-healing suggestions on manual failures, vision-assisted observation for canvas/iframe-heavy apps, per-test provider/model selection and token/cost reporting.
- **Phase 3**: headless CLI for CI (`e2e run <test>`), Docker workers, team mode with RBAC.
