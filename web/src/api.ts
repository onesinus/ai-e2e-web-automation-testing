import type { Application, AuthProfile, E2ETest, Run, Secret } from '@shared/schema';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.message) message = body.message;
      else if (body?.error) message = body.error;
    } catch { /* ignore */ }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export type AuthProfilePayload = Omit<Partial<AuthProfile>, 'formUsername' | 'formPassword'> & {
  formUsername?: string | null;
  formPassword?: string | null;
};

export const api = {
  // applications
  listApplications: () => request<Application[]>('/api/applications'),
  createApplication: (data: Partial<Application>) => request<Application>('/api/applications', { method: 'POST', body: JSON.stringify(data) }),
  updateApplication: (id: string, data: Partial<Application>) => request<Application>(`/api/applications/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteApplication: (id: string) => request<void>(`/api/applications/${id}`, { method: 'DELETE' }),

  // auth profiles
  listAuthProfiles: () => request<AuthProfile[]>('/api/auth-profiles'),
  createAuthProfile: (data: AuthProfilePayload) => request<AuthProfile>('/api/auth-profiles', { method: 'POST', body: JSON.stringify(data) }),
  updateAuthProfile: (id: string, data: AuthProfilePayload) => request<AuthProfile>(`/api/auth-profiles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteAuthProfile: (id: string) => request<void>(`/api/auth-profiles/${id}`, { method: 'DELETE' }),

  // secrets
  listSecrets: (applicationId?: string) => request<Secret[]>(`/api/secrets${applicationId ? `?applicationId=${applicationId}` : ''}`),
  saveSecret: (data: { applicationId: string; key: string; value: string }) => request<Secret>('/api/secrets', { method: 'POST', body: JSON.stringify(data) }),
  deleteSecret: (id: string) => request<void>(`/api/secrets/${id}`, { method: 'DELETE' }),

  // tests
  listTests: () => request<E2ETest[]>('/api/tests'),
  getTest: (id: string) => request<E2ETest>(`/api/tests/${id}`),
  createTest: (data: Partial<E2ETest>) => request<E2ETest>('/api/tests', { method: 'POST', body: JSON.stringify(data) }),
  updateTest: (id: string, data: Partial<E2ETest>) => request<E2ETest>(`/api/tests/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTest: (id: string) => request<void>(`/api/tests/${id}`, { method: 'DELETE' }),
  duplicateTest: (id: string) => request<E2ETest>(`/api/tests/${id}/duplicate`, { method: 'POST' }),
  exportTest: (id: string) => request<E2ETest>(`/api/tests/${id}/export`),

  // runs
  listRuns: (params?: { testId?: string; applicationId?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.testId) q.set('testId', params.testId);
    if (params?.applicationId) q.set('applicationId', params.applicationId);
    if (params?.limit) q.set('limit', String(params.limit));
    return request<Run[]>(`/api/runs${q.size ? `?${q}` : ''}`);
  },
  getRun: (id: string) => request<Run>(`/api/runs/${id}`),
  startRun: (testId: string, overrides?: Partial<E2ETest>) =>
    request<Run>('/api/runs', { method: 'POST', body: JSON.stringify({ testId, ...(overrides ? { overrides } : {}) }) }),
  cancelRun: (id: string) => request<Run>(`/api/runs/${id}/cancel`, { method: 'POST' }),
  openTrace: (id: string) => request<{ ok: boolean; tracePath: string }>(`/api/runs/${id}/open-trace`, { method: 'POST' }),

  // settings
  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (data: LlmSettingsPayload & { maxConcurrentRuns?: number }) =>
    request<{ ok: boolean }>('/api/settings', { method: 'PUT', body: JSON.stringify(data) }),
  testLlm: (data: LlmSettingsPayload) =>
    request<{ ok: boolean; reply: string }>('/api/settings/test-llm', { method: 'POST', body: JSON.stringify(data) }),
};

export interface AppSettings {
  maxConcurrentRuns: number;
  llmProvider: string;
  llmModel: string;
  llmBaseUrl: string;
  llmApiKeyConfigured: boolean;
}

export interface LlmSettingsPayload {
  llmProvider?: string;
  llmModel?: string;
  llmBaseUrl?: string;
  llmApiKey?: string;
}

export const artifactUrl = (runId: string, file: string) => `/api/artifacts/${runId}/${encodeURIComponent(file)}`;
export const runReportUrl = (runId: string) => `/api/runs/${encodeURIComponent(runId)}/report.pdf`;
export const runsReportUrl = (view: 'all' | 'passed' | 'failed' | 'active' = 'all') =>
  `/api/reports/runs.pdf?view=${encodeURIComponent(view)}`;

export function formatDuration(ms: number): string {
  if (!ms) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 10_000) return 'just now';
  if (diff < 60_000) return `${Math.round(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export const newId = () => Math.random().toString(36).slice(2, 10);
