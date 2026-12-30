/**
 * Minimal, dependency-free LLM client used by AI-driven tests.
 * Supports OpenAI, Anthropic and any OpenAI-compatible chat-completions endpoint
 * (Ollama, LM Studio, OpenRouter, Azure-style gateways, …).
 */

export type LlmProvider = 'openai' | 'anthropic' | 'openai-compatible';

export interface LlmConfig {
  provider: string;
  model: string;
  /** Optional override. For OpenAI-compatible endpoints this is required (e.g. http://localhost:11434/v1). */
  baseUrl: string;
  apiKey: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  maxTokens?: number;
  timeoutMs?: number;
}

const DEFAULT_BASE_URL: Record<LlmProvider, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  'openai-compatible': '',
};

const DEFAULT_MODEL: Record<LlmProvider, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  'openai-compatible': '',
};

function normalizeProvider(provider: string): LlmProvider | null {
  const p = provider.trim().toLowerCase();
  if (p === 'openai' || p === 'anthropic' || p === 'openai-compatible') return p;
  return null;
}

export interface ResolvedLlmConfig {
  provider: LlmProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  endpoint: string;
}

/** Validate config and resolve defaults/endpoint. Returns human-readable problems (empty = valid). */
export function validateLlmConfig(config: LlmConfig): string[] {
  const problems: string[] = [];
  const provider = normalizeProvider(config.provider);
  if (!provider) {
    problems.push(`Unsupported LLM provider "${config.provider}". Choose OpenAI, Anthropic or an OpenAI-compatible endpoint.`);
    return problems;
  }
  const model = config.model.trim() || DEFAULT_MODEL[provider];
  if (!model) problems.push('No model configured. Set an LLM model in Settings.');
  const baseUrl = (config.baseUrl.trim() || DEFAULT_BASE_URL[provider]).replace(/\/+$/, '');
  if (!baseUrl) problems.push('No base URL configured. Set the endpoint URL (e.g. http://localhost:11434/v1) in Settings.');
  if (provider !== 'openai-compatible' && !config.apiKey.trim()) {
    problems.push('No LLM API key configured. Add your API key in Settings.');
  }
  return problems;
}

export function resolveLlmConfig(config: LlmConfig): ResolvedLlmConfig {
  const problems = validateLlmConfig(config);
  if (problems.length) throw new Error(problems.join(' '));
  const provider = normalizeProvider(config.provider)!;
  const model = config.model.trim() || DEFAULT_MODEL[provider];
  const baseUrl = (config.baseUrl.trim() || DEFAULT_BASE_URL[provider]).replace(/\/+$/, '');
  let endpoint: string;
  if (provider === 'anthropic') {
    if (/\/v1\/messages$/.test(baseUrl)) endpoint = baseUrl;
    else if (/\/v1$/.test(baseUrl)) endpoint = `${baseUrl}/messages`;
    else endpoint = `${baseUrl}/v1/messages`;
  } else {
    endpoint = /\/chat\/completions$/.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  }
  return { provider, model, baseUrl, apiKey: config.apiKey.trim(), endpoint };
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const p = part as Record<string, unknown>;
        if (typeof p.text === 'string') return p.text;
        if (typeof p.content === 'string') return p.content;
      }
      return '';
    }).join('');
  }
  return '';
}

function errorDetail(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string };
    const msg = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message;
    if (msg) return String(msg).slice(0, 500);
  } catch { /* not JSON */ }
  return trimmed.slice(0, 500);
}

/** Send a chat completion request and return the assistant's text. */
export async function chatCompletion(config: LlmConfig, messages: LlmMessage[], options: ChatOptions = {}): Promise<string> {
  const resolved = resolveLlmConfig(config);
  const timeoutMs = options.timeoutMs ?? 120_000;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  let body: Record<string, unknown>;

  if (resolved.provider === 'anthropic') {
    headers['x-api-key'] = resolved.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const chat = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
    body = {
      model: resolved.model,
      max_tokens: options.maxTokens ?? 2048,
      ...(system ? { system } : {}),
      messages: chat,
    };
  } else {
    if (resolved.apiKey) headers.authorization = `Bearer ${resolved.apiKey}`;
    body = { model: resolved.model, messages };
  }

  let res: Response;
  try {
    res = await fetch(resolved.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error(`LLM request timed out after ${Math.round(timeoutMs / 1000)}s (${resolved.endpoint})`);
    }
    throw new Error(`Could not reach the LLM endpoint ${resolved.endpoint}: ${msg}`);
  }

  const raw = await res.text();
  if (!res.ok) {
    const detail = errorDetail(raw);
    throw new Error(`LLM request failed (${res.status}) from ${resolved.provider}: ${detail || res.statusText}`);
  }

  let data: Record<string, unknown>;
  try { data = JSON.parse(raw) as Record<string, unknown>; }
  catch { throw new Error(`LLM endpoint returned invalid JSON from ${resolved.endpoint}`); }

  let text = '';
  if (resolved.provider === 'anthropic') {
    text = contentToText(data.content);
  } else {
    const choices = data.choices as Array<Record<string, unknown>> | undefined;
    const first = choices?.[0];
    const message = first?.message as Record<string, unknown> | undefined;
    text = contentToText(message?.content);
    if (!text && typeof first?.text === 'string') text = first.text;
    // Some OpenAI-compatible servers return Anthropic-style content blocks at the top level.
    if (!text && data.content) text = contentToText(data.content);
  }
  if (!text.trim()) throw new Error('The LLM returned an empty response.');
  return text;
}
