import { z } from 'zod';

export const LocatorStrategy = z.enum([
  'role',
  'label',
  'placeholder',
  'text',
  'testId',
  'title',
  'css',
  'xpath',
]);
export type LocatorStrategy = z.infer<typeof LocatorStrategy>;

export const LocatorSchema = z.object({
  strategy: LocatorStrategy,
  /** For `role` this is the ARIA role (e.g. "button"); otherwise the locator value. */
  value: z.string().min(1),
  /** Accessible name, used when strategy === 'role'. */
  name: z.string().optional(),
  exact: z.boolean().optional(),
  nth: z.number().int().min(0).optional(),
});
export type Locator = z.infer<typeof LocatorSchema>;

const StepBase = {
  id: z.string().min(1),
  description: z.string().optional(),
  timeoutMs: z.number().int().positive().optional(),
  continueOnError: z.boolean().optional(),
};

export const StepSchema = z.discriminatedUnion('type', [
  z.object({ ...StepBase, type: z.literal('navigate'), url: z.string().min(1), waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle', 'commit']).optional() }),
  z.object({ ...StepBase, type: z.literal('click'), locator: LocatorSchema, fallbacks: z.array(LocatorSchema).optional(), button: z.enum(['left', 'right', 'middle']).optional(), force: z.boolean().optional() }),
  z.object({ ...StepBase, type: z.literal('fill'), locator: LocatorSchema, fallbacks: z.array(LocatorSchema).optional(), value: z.string() }),
  z.object({ ...StepBase, type: z.literal('selectOption'), locator: LocatorSchema, fallbacks: z.array(LocatorSchema).optional(), value: z.string() }),
  z.object({ ...StepBase, type: z.literal('check'), locator: LocatorSchema, fallbacks: z.array(LocatorSchema).optional(), checked: z.boolean().default(true) }),
  z.object({ ...StepBase, type: z.literal('press'), locator: LocatorSchema.optional(), fallbacks: z.array(LocatorSchema).optional(), key: z.string().min(1) }),
  z.object({ ...StepBase, type: z.literal('waitFor'), locator: LocatorSchema.optional(), fallbacks: z.array(LocatorSchema).optional(), expectation: z.enum(['visible', 'hidden', 'enabled', 'disabled', 'url', 'text']), value: z.string().optional(), timeoutMs: z.number().int().positive().optional() }),
  z.object({ ...StepBase, type: z.literal('assert'), locator: LocatorSchema.optional(), fallbacks: z.array(LocatorSchema).optional(), assertion: z.enum(['visible', 'hidden', 'enabled', 'text', 'containsText', 'value', 'attribute', 'url', 'count']), expected: z.string(), attribute: z.string().optional() }),
  z.object({ ...StepBase, type: z.literal('extract'), locator: LocatorSchema, fallbacks: z.array(LocatorSchema).optional(), extract: z.enum(['text', 'value', 'attribute']), attribute: z.string().optional(), variable: z.string().min(1) }),
  z.object({ ...StepBase, type: z.literal('setVariable'), name: z.string().min(1), value: z.string() }),
  z.object({ ...StepBase, type: z.literal('screenshot'), name: z.string().optional(), fullPage: z.boolean().optional() }),
  z.object({ ...StepBase, type: z.literal('wait'), ms: z.number().int().positive() }),
  z.object({ ...StepBase, type: z.literal('subFlow'), testId: z.string().min(1) }),
  z.object({ ...StepBase, type: z.literal('apiRequest'), method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), url: z.string().min(1), headers: z.record(z.string()).optional(), body: z.string().optional(), expectStatus: z.number().int().optional() }),
]);
export type Step = z.infer<typeof StepSchema>;
export type StepType = Step['type'];

export const STEP_TYPES: StepType[] = [
  'navigate', 'click', 'fill', 'selectOption', 'check', 'press', 'waitFor',
  'assert', 'extract', 'setVariable', 'screenshot', 'wait', 'subFlow', 'apiRequest',
];

export const STEP_LABELS: Record<StepType, string> = {
  navigate: 'Navigate',
  click: 'Click',
  fill: 'Fill input',
  selectOption: 'Select option',
  check: 'Check / uncheck',
  press: 'Press key',
  waitFor: 'Wait for',
  assert: 'Assert',
  extract: 'Extract value',
  setVariable: 'Set variable',
  screenshot: 'Screenshot',
  wait: 'Wait (ms)',
  subFlow: 'Run flow',
  apiRequest: 'API request',
};

export const STEP_CATEGORIES: Record<string, StepType[]> = {
  Navigation: ['navigate', 'wait', 'screenshot'],
  Interactions: ['click', 'fill', 'selectOption', 'check', 'press'],
  Verification: ['assert', 'waitFor'],
  'Data & reuse': ['extract', 'setVariable', 'subFlow', 'apiRequest'],
};

export const AuthType = z.enum(['none', 'basic', 'form', 'basic+form']);
export type AuthType = z.infer<typeof AuthType>;

export const AuthProfileSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  type: AuthType,
  /** Browser HTTP Basic/Digest credentials (popup). */
  username: z.string().optional(),
  password: z.string().optional(),
  /** Website form credentials; when omitted the browser credentials above are reused. */
  formUsername: z.string().optional(),
  formPassword: z.string().optional(),
  loginUrl: z.string().optional(),
  userField: z.string().optional(),
  passField: z.string().optional(),
  submitLocator: LocatorSchema.optional(),
  successUrlPattern: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AuthProfile = z.infer<typeof AuthProfileSchema>;

export const ApplicationSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  baseUrl: z.string().min(1),
  browser: z.enum(['chromium', 'firefox', 'webkit']).default('chromium'),
  headless: z.boolean().default(true),
  viewportWidth: z.number().int().positive().default(1280),
  viewportHeight: z.number().int().positive().default(720),
  defaultTimeoutMs: z.number().int().positive().default(15000),
  ignoreHTTPSErrors: z.boolean().default(false),
  authProfileId: z.string().nullable().optional(),
  setupTestId: z.string().nullable().optional(),
  env: z.record(z.string()).default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Application = z.infer<typeof ApplicationSchema>;

export const SecretSchema = z.object({
  id: z.string(),
  applicationId: z.string(),
  key: z.string().min(1),
  createdAt: z.string(),
});
export type Secret = z.infer<typeof SecretSchema>;

export const TestModeSchema = z.enum(['manual', 'ai']);
export type TestMode = z.infer<typeof TestModeSchema>;

export const E2ETestSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  description: z.string().default(''),
  applicationId: z.string().min(1),
  /** manual = deterministic visual steps; ai = an LLM drives the browser from a prompt on every run. */
  mode: TestModeSchema.default('manual'),
  /** Plain-English goal for AI tests. */
  prompt: z.string().default(''),
  /** Safety budget for AI tests: maximum observe → act → observe iterations. */
  maxSteps: z.number().int().min(1).max(50).default(20),
  steps: z.array(StepSchema).default([]),
  variables: z.record(z.string()).default({}),
  timeoutMs: z.number().int().positive().default(60000),
  retries: z.number().int().min(0).max(5).default(0),
  tags: z.array(z.string()).default([]),
  isFlow: z.boolean().default(false),
  /** Opt-in: capture a screenshot and observed details after every step/action for a complete tester report. */
  detailedReport: z.boolean().default(false),
  version: z.number().int().default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type E2ETest = z.infer<typeof E2ETestSchema>;

/** A single verification performed by a step (expected vs actual). */
export const StepCheckSchema = z.object({
  label: z.string(),
  expected: z.string().optional(),
  actual: z.string().optional(),
  passed: z.boolean().optional(),
});
export type StepCheck = z.infer<typeof StepCheckSchema>;

/** Extra evidence captured for a step when the test has `detailedReport` enabled. */
export const StepDetailSchema = z.object({
  url: z.string().optional(),
  title: z.string().optional(),
  expected: z.string().optional(),
  observed: z.string().optional(),
  checks: z.array(StepCheckSchema).optional(),
  data: z.record(z.string()).optional(),
  /** Visible page text after the step (truncated). */
  pageText: z.string().optional(),
});
export type StepDetail = z.infer<typeof StepDetailSchema>;

export const StepResultSchema = z.object({
  stepId: z.string(),
  type: z.string(),
  description: z.string().optional(),
  status: z.enum(['passed', 'failed', 'skipped']),
  durationMs: z.number(),
  error: z.string().optional(),
  screenshot: z.string().optional(),
  variables: z.record(z.string()).optional(),
  /** Detailed observed evidence — only present when the run was started with detailed reporting. */
  details: StepDetailSchema.optional(),
});
export type StepResult = z.infer<typeof StepResultSchema>;

export const RunStatus = z.enum(['queued', 'running', 'passed', 'failed', 'cancelled', 'error']);
export type RunStatus = z.infer<typeof RunStatus>;

export const RunSchema = z.object({
  id: z.string(),
  testId: z.string(),
  testName: z.string(),
  applicationId: z.string(),
  applicationName: z.string(),
  status: RunStatus,
  trigger: z.string().default('manual'),
  attempt: z.number().int().default(1),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().default(0),
  error: z.string().nullable(),
  stepResults: z.array(StepResultSchema).default([]),
  logs: z.array(z.string()).default([]),
  artifacts: z.array(z.string()).default([]),
  testVersion: z.number().int().default(1),
  testSnapshot: E2ETestSchema.optional(),
});
export type Run = z.infer<typeof RunSchema>;

export function createStep(type: StepType, id: string): Step {
  const defaultLocator: Locator = { strategy: 'role', value: 'button', name: '' };
  switch (type) {
    case 'navigate': return { id, type, url: '{{baseUrl}}/' };
    case 'click': return { id, type, locator: defaultLocator };
    case 'fill': return { id, type, locator: { strategy: 'label', value: '' }, value: '' };
    case 'selectOption': return { id, type, locator: { strategy: 'label', value: '' }, value: '' };
    case 'check': return { id, type, locator: { strategy: 'label', value: '' }, checked: true };
    case 'press': return { id, type, key: 'Enter' };
    case 'waitFor': return { id, type, expectation: 'visible', locator: { strategy: 'text', value: '' } };
    case 'assert': return { id, type, assertion: 'visible', locator: { strategy: 'text', value: '' }, expected: '' };
    case 'extract': return { id, type, locator: { strategy: 'css', value: '' }, extract: 'text', variable: 'value' };
    case 'setVariable': return { id, type, name: 'myVar', value: '' };
    case 'screenshot': return { id, type, fullPage: false };
    case 'wait': return { id, type, ms: 500 };
    case 'subFlow': return { id, type, testId: '' };
    case 'apiRequest': return { id, type, method: 'GET', url: '{{baseUrl}}/' };
  }
}

export function summarizeStep(step: Step): string {
  const loc = 'locator' in step && step.locator
    ? `${step.locator.strategy}(${step.locator.name || step.locator.value})`
    : '';
  switch (step.type) {
    case 'navigate': return step.url;
    case 'click': return loc;
    case 'fill': return `${loc} = ${step.value}`;
    case 'selectOption': return `${loc} = ${step.value}`;
    case 'check': return `${loc} (${step.checked ? 'check' : 'uncheck'})`;
    case 'press': return `${loc ? loc + ' · ' : ''}${step.key}`;
    case 'waitFor': return `${step.expectation}${loc ? ' · ' + loc : ''}${step.value ? ' · ' + step.value : ''}`;
    case 'assert': return `${step.assertion} ${step.expected}${loc ? ' · ' + loc : ''}`;
    case 'extract': return `${step.extract} → {{${step.variable}}}`;
    case 'setVariable': return `{{${step.name}}} = ${step.value}`;
    case 'screenshot': return step.name || 'capture';
    case 'wait': return `${step.ms} ms`;
    case 'subFlow': return step.testId;
    case 'apiRequest': return `${step.method} ${step.url}`;
  }
}
