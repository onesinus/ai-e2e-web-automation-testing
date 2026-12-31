export interface VariableContext {
  baseUrl: string;
  env: Record<string, string>;
  secrets: Record<string, string>;
  vars: Record<string, string>;
  steps: Record<string, string>;
}

const VAR_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Returns the interpolated string and the list of secret values that appeared in it. */
export function interpolate(template: string, ctx: VariableContext): { value: string; usedSecrets: string[] } {
  const usedSecrets: string[] = [];
  let depth = 0;
  let current = template;

  while (current.includes('{{') && depth < 5) {
    current = current.replace(VAR_PATTERN, (_, raw: string) => {
      const key = raw.trim();
      if (key.startsWith('secrets.')) {
        const val = ctx.secrets[key.slice(8)] ?? '';
        if (val) usedSecrets.push(val);
        return val;
      }
      if (key.startsWith('env.')) return ctx.env[key.slice(4)] ?? '';
      if (key.startsWith('steps.')) return ctx.steps[key.slice(6)] ?? '';
      if (key === 'baseUrl') return ctx.baseUrl;
      return ctx.vars[key] ?? '';
    });
    depth++;
  }
  return { value: current, usedSecrets };
}

/**
 * Resolve an application's base URL, allowing it to be a literal URL or a
 * template referencing {{secrets.NAME}}, {{env.NAME}} or test variables
 * (e.g. "{{secrets.baseUrl}}"). Trailing slashes are removed.
 */
export function resolveBaseUrl(template: string, ctx: Omit<VariableContext, 'baseUrl'>): string {
  const raw = template.trim();
  const value = raw.includes('{{') ? interpolate(raw, { ...ctx, baseUrl: '' }).value : raw;
  return value.trim().replace(/\/+$/, '');
}

export function sanitize(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 3) out = out.split(secret).join('***');
  }
  return out;
}
