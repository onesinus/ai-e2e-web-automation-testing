import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { db, getSetting, rowToTest } from './server/db.ts';
import type { E2ETest } from './shared/schema.ts';

const WORKER_PATH = fileURLToPath(new URL('./server/runner-worker.ts', import.meta.url));
/** Package root (or repo root): worker processes run from here so `tsx` and relative paths resolve. */
const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const TSX_IMPORT_URL = import.meta.resolve('tsx');
const active = new Map<string, ChildProcess>();
let pumping = false;

export function recoverInterruptedRuns(): void {
  const now = new Date().toISOString();
  db.prepare(`UPDATE runs SET status = 'error', error = 'Interrupted by server restart', finished_at = ?
              WHERE status IN ('running', 'queued')`).run(now);
}

export function enqueueRun(testId: string, trigger = 'manual', overrides?: Partial<E2ETest>): string {
  const testRow = db.prepare('SELECT * FROM tests WHERE id = ?').get(testId) as Record<string, unknown> | undefined;
  if (!testRow) throw new Error(`Test not found: ${testId}`);
  const appRow = db.prepare('SELECT * FROM applications WHERE id = ?').get(String(testRow.application_id)) as Record<string, unknown> | undefined;
  if (!appRow) throw new Error('The application assigned to this test no longer exists');

  const snapshot: E2ETest = { ...rowToTest(testRow), ...overrides };
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO runs (id, test_id, test_name, application_id, application_name, status, trigger,
              attempt, started_at, finished_at, duration_ms, error, step_results_json, logs_json,
              artifacts_json, test_version, test_snapshot_json)
              VALUES (?, ?, ?, ?, ?, 'queued', ?, 1, NULL, NULL, 0, NULL, '[]', '[]', '[]', ?, ?)`)
    .run(id, snapshot.id, snapshot.name, String(appRow.id), String(appRow.name), trigger, snapshot.version, JSON.stringify(snapshot));
  pump();
  return id;
}

export function cancelRun(runId: string): boolean {
  const row = db.prepare('SELECT status FROM runs WHERE id = ?').get(runId) as { status: string } | undefined;
  if (!row) return false;
  if (row.status === 'queued') {
    db.prepare(`UPDATE runs SET status = 'cancelled', error = 'Run cancelled', finished_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), runId);
    return true;
  }
  if (row.status !== 'running') return false;

  const child = active.get(runId);
  if (child?.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGTERM');
    }
  }
  db.prepare(`UPDATE runs SET status = 'cancelled', error = 'Run cancelled', finished_at = ? WHERE id = ? AND status = 'running'`)
    .run(new Date().toISOString(), runId);
  return true;
}

export function pump(): void {
  if (pumping) return;
  pumping = true;
  try {
    const maxConcurrent = Math.max(1, Math.min(4, Number(getSetting('maxConcurrentRuns', '1')) || 1));
    while (active.size < maxConcurrent) {
      const next = db.prepare(`SELECT id FROM runs WHERE status = 'queued' ORDER BY rowid ASC LIMIT 1`).get() as { id: string } | undefined;
      if (!next) break;
      const now = new Date().toISOString();
      const updated = db.prepare(`UPDATE runs SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'`)
        .run(now, next.id);
      if (Number(updated.changes) === 0) continue;

      const child = spawn(process.execPath, ['--import', TSX_IMPORT_URL, WORKER_PATH, next.id], {
        cwd: PACKAGE_ROOT,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      active.set(next.id, child);
      child.stdout?.on('data', (d: Buffer) => process.stdout.write(`[run ${next.id.slice(0, 8)}] ${d}`));
      child.stderr?.on('data', (d: Buffer) => process.stderr.write(`[run ${next.id.slice(0, 8)}] ${d}`));
      child.on('exit', (code) => {
        active.delete(next.id);
        const row = db.prepare('SELECT status FROM runs WHERE id = ?').get(next.id) as { status: string } | undefined;
        if (row?.status === 'running') {
          db.prepare(`UPDATE runs SET status = 'error', error = ?, finished_at = ? WHERE id = ?`)
            .run(`Worker exited unexpectedly (code ${code})`, new Date().toISOString(), next.id);
        }
        setImmediate(pump);
      });
    }
  } finally {
    pumping = false;
  }
}
