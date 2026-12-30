#!/usr/bin/env node
/**
 * Launcher for `npx ai-e2e-web-automation-testing` (or a global install).
 *
 * Keeps everything the server needs inside the installed package while storing your data
 * (database, artifacts) in a stable folder under your home directory, so upgrades via npx
 * never lose your tests. Override with E2E_DATA_DIR, PORT and HOST like before.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`AI E2E Web Automation Testing needs Node.js 22.13 or newer (you have ${process.versions.node}).`);
  process.exit(1);
}

const PORT = process.env.PORT || '4173';
const HOST = process.env.HOST || '127.0.0.1';
const dataDir = process.env.E2E_DATA_DIR
  ? path.resolve(process.env.E2E_DATA_DIR)
  : path.join(os.homedir(), '.ai-e2e-web-automation-testing', 'data');
fs.mkdirSync(dataDir, { recursive: true });

// First run: make sure Playwright's Chromium is available. It is downloaded once into the user's
// Playwright cache, so later runs (and future npx upgrades) reuse it.
if (process.env.E2E_SKIP_BROWSER_INSTALL !== '1') {
  try {
    const require = createRequire(import.meta.url);
    const { chromium } = require('playwright');
    const executable = chromium.executablePath();
    if (!executable || !fs.existsSync(executable)) {
      console.log('Chromium for Playwright is not installed yet — downloading it once (about 150 MB)…');
      const playwrightDir = path.dirname(require.resolve('playwright/package.json'));
      const res = spawnSync(process.execPath, [path.join(playwrightDir, 'cli.js'), 'install', 'chromium'], {
        cwd: PACKAGE_ROOT,
        stdio: 'inherit',
      });
      if (res.status !== 0) {
        console.warn('Chromium could not be installed automatically. Run "npx playwright install chromium", then start again.');
      }
    }
  } catch (err) {
    console.warn(`Could not verify the Playwright browser install: ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log('');
console.log(`  ${pkg.name} v${pkg.version}`);
console.log(`  Open:  http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
console.log(`  Data:  ${dataDir}`);
console.log('');

const serverEntry = path.join(PACKAGE_ROOT, 'src', 'server', 'index.ts');
const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), serverEntry], {
  cwd: PACKAGE_ROOT,
  env: { ...process.env, E2E_DATA_DIR: dataDir },
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
