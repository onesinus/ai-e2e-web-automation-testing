import path from 'node:path';
import { ARTIFACTS_DIR, db, getSetting, rowToApplication, rowToAuthProfile, rowToRun, rowToTest } from './db.ts';
import { decrypt } from './vault.ts';
import { runTest } from '../engine/runner.ts';
import { runAiTest } from '../engine/ai-runner.ts';
import type { LlmConfig } from '../engine/llm.ts';
import type { E2ETest, StepResult } from '../shared/schema.ts';

const runId = process.argv[2];
if (!runId) {
  console.error('Usage: runner-worker.ts <runId>');
  process.exit(1);
}

let cancelled = false;
process.on('SIGTERM', () => {
  cancelled = true;
  db.prepare(`UPDATE runs SET status = 'cancelled', error = 'Run cancelled', finished_at = ? WHERE id = ? AND status = 'running'`)
    .run(new Date().toISOString(), runId);
  process.exit(0);
});

async function main() {
  const runRow = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as Record<string, unknown> | undefined;
  if (!runRow) throw new Error(`Run not found: ${runId}`);
  const run = rowToRun(runRow);
  const snapshot: E2ETest = run.testSnapshot ?? rowToTest(
    db.prepare('SELECT * FROM tests WHERE id = ?').get(run.testId) as Record<string, unknown>
  );
  const appRow = db.prepare('SELECT * FROM applications WHERE id = ?').get(run.applicationId) as Record<string, unknown> | undefined;
  if (!appRow) throw new Error('Application no longer exists');
  const application = rowToApplication(appRow);

  const authRow = application.authProfileId
    ? db.prepare('SELECT * FROM auth_profiles WHERE id = ?').get(application.authProfileId) as Record<string, unknown> | undefined
    : undefined;
  const auth = authRow ? rowToAuthProfile(authRow) : null;
  const basicPassword = authRow?.password_enc ? decrypt(String(authRow.password_enc)) : undefined;
  // Website form credentials can differ from the browser Basic/Digest account
  const formUsername = authRow?.form_username ? String(authRow.form_username) : undefined;
  const formPassword = authRow?.form_password_enc ? decrypt(String(authRow.form_password_enc)) : basicPassword;

  const secrets: Record<string, string> = {};
  const secretRows = db.prepare('SELECT key, value_enc FROM secrets WHERE application_id = ?').all(application.id) as Array<{ key: string; value_enc: string }>;
  for (const s of secretRows) {
    try { secrets[s.key] = decrypt(s.value_enc); } catch { /* ignore broken secret */ }
  }

  const flows: Record<string, E2ETest> = {};
  const flowRows = db.prepare('SELECT * FROM tests WHERE is_flow = 1').all() as Array<Record<string, unknown>>;
  for (const f of flowRows) flows[String(f.id)] = rowToTest(f);

  const artifactDir = path.join(ARTIFACTS_DIR, runId);
  const allLogs: string[] = [];
  const maxAttempts = Math.max(1, snapshot.retries + 1);
  let finalResult: Awaited<ReturnType<typeof runTest>> | undefined;
  let lastStepResults: StepResult[] = [];
  let artifacts: string[] = [];

  // AI tests read the LLM provider configuration from Settings; the API key is decrypted only inside this worker.
  const isAiTest = snapshot.mode === 'ai';
  const llm: LlmConfig = {
    provider: getSetting('llmProvider', 'openai'),
    model: getSetting('llmModel', ''),
    baseUrl: getSetting('llmBaseUrl', ''),
    apiKey: '',
  };
  if (isAiTest) {
    const storedKey = getSetting('llmApiKey', '');
    if (storedKey) llm.apiKey = decrypt(storedKey);
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (cancelled) break;
    if (attempt > 1) allLogs.push(`\n--- Retry ${attempt} of ${maxAttempts} ---`);
    const common = {
      test: snapshot,
      application,
      auth,
      basicPassword,
      formUsername,
      formPassword,
      secrets,
      flows,
      artifactDir,
      detailed: snapshot.detailedReport === true,
      onLog: (line: string) => allLogs.push(line),
      attempt,
    };
    const result = isAiTest
      ? await runAiTest({
          ...common,
          llm,
          onProgress: ({ stepResults }) => {
            // Live progress: the run detail page polls this while the agent is still working.
            db.prepare(`UPDATE runs SET step_results_json = ?, logs_json = ?, artifacts_json = ? WHERE id = ? AND status = 'running'`)
              .run(JSON.stringify(stepResults), JSON.stringify(allLogs), JSON.stringify(artifacts), runId);
          },
        })
      : await runTest(common);
    finalResult = result;
    lastStepResults = result.stepResults;
    artifacts = Array.from(new Set([...artifacts, ...result.artifacts]));
    if (result.status !== 'failed') break;
  }

  if (cancelled) return;
  const now = new Date().toISOString();
  const start = run.startedAt ? new Date(run.startedAt).getTime() : Date.now();
  db.prepare(`UPDATE runs SET status = ?, finished_at = ?, duration_ms = ?, error = ?,
              step_results_json = ?, logs_json = ?, artifacts_json = ?
              WHERE id = ? AND status = 'running'`)
    .run(
      finalResult?.status ?? 'error',
      now,
      Date.now() - start,
      finalResult?.status === 'passed' ? null : (finalResult?.error ?? 'Run ended without a result'),
      JSON.stringify(lastStepResults),
      JSON.stringify(allLogs),
      JSON.stringify(artifacts),
      runId,
    );
}

main().catch((err) => {
  if (cancelled) return;
  const message = err instanceof Error ? err.stack || err.message : String(err);
  console.error(message);
  db.prepare(`UPDATE runs SET status = 'error', error = ?, finished_at = ? WHERE id = ? AND status = 'running'`)
    .run(message, new Date().toISOString(), runId);
  process.exit(1);
});
