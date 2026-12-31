# AI E2E Web Automation Testing

**A local-first, app-agnostic end-to-end testing workbench for web apps: build deterministic tests visually, or describe a goal in plain English and let an LLM drive a real browser until it proves the result.**

[![GitHub](https://img.shields.io/badge/GitHub-onesinus%2Fai--e2e--web--automation--testing-181717?logo=github)](https://github.com/onesinus/ai-e2e-web-automation-testing)
[![npm](https://img.shields.io/badge/npm-ai--e2e--web--automation--testing-CB3837?logo=npm)](https://www.npmjs.com/package/ai-e2e-web-automation-testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/onesinus/ai-e2e-web-automation-testing/blob/main/LICENSE)

![An AI prompt test passing — agent actions, logs and the proof screenshot](https://raw.githubusercontent.com/onesinus/ai-e2e-web-automation-testing/main/docs/screenshots/run-detail.png)

> **One workbench, two ways to test.** Manual tests replay exact visual steps. AI prompt tests send the LLM a fresh snapshot of the live page before every action and let it decide what to do next — no selectors to write. Both modes share the same applications, auth profiles, encrypted secrets, run queue, retries, live logs, screenshots, Playwright traces and run history.

## Why this image

- **AI prompt tests (LLM-driven)** — write a goal such as *"Apply promo code SAVE10 and verify the total is $108.00."* On every run an LLM observes the page, picks one browser action at a time, and finishes with a pass/fail proof it actually saw.
- **Manual tests (deterministic)** — a visual step builder with 14 step types, resilient locators with fallback chains, variables, data extraction, reusable login flows, API-request steps and assertions. No LLM needed.
- **Bring your own LLM key** — OpenAI is the default (`gpt-4o-mini` works out of the box), with Anthropic and any OpenAI-compatible endpoint (Ollama, LM Studio, OpenRouter, gateways) supported.
- **Real auth, sealed secrets** — browser Basic/Digest popups and/or website login forms. Passwords, secrets and the LLM key are encrypted at rest and never returned by the API or sent to the LLM.
- **Local-first & private** — one Node.js server, SQLite through Node's built-in `node:sqlite`, no external database. Your tests, page snapshots and artifacts stay in your data volume; only the AI model request leaves the container.
- **Debuggable by default** — live logs, step timings, proof/failure screenshots, Playwright traces for failures, per-step detailed reports and downloadable PDF reports.
- **Built for real suites** — isolated worker processes, per-run browser contexts, concurrency limit, queued runs, automatic retries, cancellation, flows and setup steps.

## Run with Docker

The image includes **Node 24**, **Chromium** and all required system libraries — no Node.js or Playwright setup on the host.

```bash
docker run -d \
  --name ai-e2e-tester \
  --restart unless-stopped \
  -p 127.0.0.1:4173:4173 \
  -v e2e-data:/data \
  --shm-size=1gb \
  onesinus/ai-e2e-web-automation-testing:latest
```

Then open **http://127.0.0.1:4173**.

- **Logs:** `docker logs -f ai-e2e-tester`
- **Stop:** `docker stop ai-e2e-tester`
- **Data:** SQLite database, artifacts and the vault key (`vault.key`) live in the `/data` volume, so restarts and image upgrades keep your tests and settings.
- **Port:** change the host side of `-p`, e.g. `-p 127.0.0.1:4180:4173`.
- **Images:** use `:latest` or pin a release tag, e.g. `onesinus/ai-e2e-web-automation-testing:0.3.0`.
- **Firefox/WebKit:** this image ships Chromium only. Build a custom image adding them to the `playwright install` step in the [Dockerfile](https://github.com/onesinus/ai-e2e-web-automation-testing/blob/main/Dockerfile) if needed.

### Docker Compose

```yaml
services:
  e2e-tester:
    image: onesinus/ai-e2e-web-automation-testing:latest
    container_name: ai-e2e-tester
    restart: unless-stopped
    ports:
      - "127.0.0.1:4173:4173"
    environment:
      HOST: 0.0.0.0
      PORT: 4173
      E2E_DATA_DIR: /data
      XDG_CONFIG_HOME: /data/config
      E2E_SKIP_BROWSER_INSTALL: "1"
    volumes:
      - e2e-data:/data
    shm_size: "1gb"
    stop_grace_period: 30s

volumes:
  e2e-data:
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `0.0.0.0` in the image | Bind address inside the container |
| `PORT` | `4173` | HTTP port |
| `E2E_DATA_DIR` | `/data` | SQLite database, artifacts and runtime data |
| `XDG_CONFIG_HOME` | `/data/config` | Location of the vault key used to encrypt secrets |
| `E2E_SKIP_BROWSER_INSTALL` | `1` in the image | Skip the runtime Chromium download check |

## Security

> **This app has no login screen** and it can drive a browser and decrypt stored secrets. **Do not expose port 4173 directly to the public internet.**

Bind the port to localhost (`127.0.0.1:4173:4173`) and reach it through an SSH tunnel:

```bash
ssh -L 4173:127.0.0.1:4173 user@your-server
```

or put it behind a reverse proxy (Caddy/Nginx) with HTTPS and basic auth, and restrict the port in your firewall. Inside the container the app binds `HOST=0.0.0.0` so the published port works.

## Quick try

1. Open the UI and use the seeded demo application/test, or create a new test.
2. For **AI prompt tests**: go to **Settings → AI prompt tests**, paste an OpenAI API key (or configure Anthropic / an OpenAI-compatible endpoint), and click **Test connection**.
3. Back in the test editor, press **Run with AI** and watch actions and logs arrive live.
4. For **manual tests**: build steps in the visual editor, save and press **Run**.

## Links

- **Source, full documentation & screenshots:** https://github.com/onesinus/ai-e2e-web-automation-testing
- **npm package:** https://www.npmjs.com/package/ai-e2e-web-automation-testing
- **Issues:** https://github.com/onesinus/ai-e2e-web-automation-testing/issues

## License

[MIT](https://github.com/onesinus/ai-e2e-web-automation-testing/blob/main/LICENSE) © 2026 Onesinus Saut Parulian.
