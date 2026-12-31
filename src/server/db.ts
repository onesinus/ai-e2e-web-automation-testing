import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Application, AuthProfile, E2ETest, Run, StepResult } from '../shared/schema.ts';

export const DATA_DIR = process.env.E2E_DATA_DIR
  ? path.resolve(process.env.E2E_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
export const ARTIFACTS_DIR = path.join(DATA_DIR, 'artifacts');
export const DB_PATH = path.join(DATA_DIR, 'e2e.db');

fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS auth_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'none',
  username TEXT,
  password_enc TEXT,
  form_username TEXT,
  form_password_enc TEXT,
  login_url TEXT,
  user_field TEXT,
  pass_field TEXT,
  submit_locator TEXT,
  success_url_pattern TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  browser TEXT NOT NULL DEFAULT 'chromium',
  headless INTEGER NOT NULL DEFAULT 1,
  viewport_w INTEGER NOT NULL DEFAULT 1280,
  viewport_h INTEGER NOT NULL DEFAULT 720,
  default_timeout INTEGER NOT NULL DEFAULT 15000,
  ignore_https_errors INTEGER NOT NULL DEFAULT 0,
  auth_profile_id TEXT,
  setup_test_id TEXT,
  env_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS secrets (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_enc TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(application_id, key)
);

CREATE TABLE IF NOT EXISTS tests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  application_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'manual',
  prompt TEXT NOT NULL DEFAULT '',
  max_steps INTEGER NOT NULL DEFAULT 20,
  steps_json TEXT NOT NULL DEFAULT '[]',
  variables_json TEXT NOT NULL DEFAULT '{}',
  timeout_ms INTEGER NOT NULL DEFAULT 60000,
  retries INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  is_flow INTEGER NOT NULL DEFAULT 0,
  detailed_report INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  test_id TEXT NOT NULL,
  test_name TEXT NOT NULL,
  application_id TEXT NOT NULL,
  application_name TEXT NOT NULL,
  status TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'manual',
  attempt INTEGER NOT NULL DEFAULT 1,
  started_at TEXT,
  finished_at TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  step_results_json TEXT NOT NULL DEFAULT '[]',
  logs_json TEXT NOT NULL DEFAULT '[]',
  artifacts_json TEXT NOT NULL DEFAULT '[]',
  test_version INTEGER NOT NULL DEFAULT 1,
  test_snapshot_json TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_started ON runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_test ON runs(test_id);
`);

// Lightweight migrations for databases created by earlier versions
const authColumns = (db.prepare('PRAGMA table_info(auth_profiles)').all() as Array<{ name: string }>).map((c) => c.name);
if (!authColumns.includes('form_username')) db.exec('ALTER TABLE auth_profiles ADD COLUMN form_username TEXT');
if (!authColumns.includes('form_password_enc')) db.exec('ALTER TABLE auth_profiles ADD COLUMN form_password_enc TEXT');

const testColumns = (db.prepare('PRAGMA table_info(tests)').all() as Array<{ name: string }>).map((c) => c.name);
if (!testColumns.includes('mode')) db.exec("ALTER TABLE tests ADD COLUMN mode TEXT NOT NULL DEFAULT 'manual'");
if (!testColumns.includes('prompt')) db.exec("ALTER TABLE tests ADD COLUMN prompt TEXT NOT NULL DEFAULT ''");
if (!testColumns.includes('max_steps')) db.exec('ALTER TABLE tests ADD COLUMN max_steps INTEGER NOT NULL DEFAULT 20');
if (!testColumns.includes('detailed_report')) db.exec('ALTER TABLE tests ADD COLUMN detailed_report INTEGER NOT NULL DEFAULT 0');

const parse = <T>(json: string | null | undefined, fallback: T): T => {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
};

type Row = Record<string, unknown>;
const str = (v: unknown) => String(v ?? '');
const nullable = (v: unknown) => v == null ? null : String(v);
const num = (v: unknown) => Number(v ?? 0);
const bool = (v: unknown) => Boolean(v);

export function rowToAuthProfile(r: Row): AuthProfile {
  return {
    id: str(r.id), name: str(r.name), type: str(r.type) as AuthProfile['type'],
    username: nullable(r.username) ?? undefined,
    password: nullable(r.password_enc) ? '[encrypted]' : undefined,
    formUsername: nullable(r.form_username) ?? undefined,
    formPassword: nullable(r.form_password_enc) ? '[encrypted]' : undefined,
    loginUrl: nullable(r.login_url) ?? undefined,
    userField: nullable(r.user_field) ?? undefined,
    passField: nullable(r.pass_field) ?? undefined,
    submitLocator: parse(r.submit_locator as string, undefined),
    successUrlPattern: nullable(r.success_url_pattern) ?? undefined,
    createdAt: str(r.created_at), updatedAt: str(r.updated_at),
  };
}

export function rowToApplication(r: Row): Application {
  return {
    id: str(r.id), name: str(r.name), baseUrl: str(r.base_url),
    browser: str(r.browser) as Application['browser'],
    headless: bool(r.headless),
    viewportWidth: num(r.viewport_w), viewportHeight: num(r.viewport_h),
    defaultTimeoutMs: num(r.default_timeout),
    ignoreHTTPSErrors: bool(r.ignore_https_errors),
    authProfileId: nullable(r.auth_profile_id),
    setupTestId: nullable(r.setup_test_id),
    env: parse(r.env_json as string, {}),
    createdAt: str(r.created_at), updatedAt: str(r.updated_at),
  };
}

export function rowToTest(r: Row): E2ETest {
  return {
    id: str(r.id), name: str(r.name), description: str(r.description),
    applicationId: str(r.application_id),
    mode: str(r.mode) === 'ai' ? 'ai' : 'manual',
    prompt: str(r.prompt),
    maxSteps: num(r.max_steps) || 20,
    steps: parse(r.steps_json as string, []),
    variables: parse(r.variables_json as string, {}),
    timeoutMs: num(r.timeout_ms) || 60000,
    retries: num(r.retries),
    tags: parse(r.tags_json as string, []),
    isFlow: bool(r.is_flow),
    detailedReport: bool(r.detailed_report),
    version: num(r.version) || 1,
    createdAt: str(r.created_at), updatedAt: str(r.updated_at),
  };
}

export function rowToRun(r: Row): Run {
  return {
    id: str(r.id), testId: str(r.test_id), testName: str(r.test_name),
    applicationId: str(r.application_id), applicationName: str(r.application_name),
    status: str(r.status) as Run['status'],
    trigger: str(r.trigger), attempt: num(r.attempt) || 1,
    startedAt: nullable(r.started_at), finishedAt: nullable(r.finished_at),
    durationMs: num(r.duration_ms), error: nullable(r.error),
    stepResults: parse<StepResult[]>(r.step_results_json as string, []),
    logs: parse<string[]>(r.logs_json as string, []),
    artifacts: parse<string[]>(r.artifacts_json as string, []),
    testVersion: num(r.test_version) || 1,
    testSnapshot: parse(r.test_snapshot_json as string, undefined),
  };
}

export function getSetting(key: string, fallback: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
  return row ? str(row.value) : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}
