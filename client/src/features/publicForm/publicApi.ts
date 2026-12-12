// The hosted form talks to the public API with plain fetch: no axios, no auth interceptors, so
// a visitor can never trigger a token refresh (guests have no session) and the page stays small.
import type { Attribution } from './params';
import type { FieldErrors, FieldName } from './validation';

const BASE = `${import.meta.env.VITE_API_URL ?? ''}/api/v1/public/forms`;
const TIMEOUT_MS = 15_000;

export interface FormConfig {
  business: { name: string; vertical: string };
  form: {
    askBudget: boolean;
    askTimeline: boolean;
    consentText: string;
    consentVersion: number;
  };
  renderToken: string;
  /** Present (true) only while the server runs in DEMO_MODE. */
  demo?: boolean;
}

export type LoadResult =
  | { kind: 'ok'; config: FormConfig }
  | { kind: 'not_found' | 'rate_limited' | 'network' | 'server' };

export type SubmitResult =
  | { kind: 'ok' }
  | { kind: 'invalid'; fieldErrors: FieldErrors }
  | { kind: 'expired' | 'not_found' | 'rate_limited' | 'network' | 'server' };

export interface SubmitPayload {
  contact: { name: string; phone: string; email?: string };
  message: string;
  budget?: string;
  timeline?: string;
  consent: true;
  consentVersion: number;
  renderToken: string;
  companyUrl?: string;
  attribution?: Attribution;
}

async function call(url: string, init: RequestInit): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, credentials: 'omit' });
  } catch {
    return null; // offline, DNS, timeout: the caller shows a "check your connection" message
  } finally {
    clearTimeout(timer);
  }
}

async function readError(res: Response): Promise<{ code?: string; details?: unknown }> {
  try {
    const body: unknown = await res.json();
    const error = (body as { error?: { code?: unknown; details?: unknown } }).error;
    return {
      code: typeof error?.code === 'string' ? error.code : undefined,
      details: error?.details,
    };
  } catch {
    return {};
  }
}

const URL_FOR = (formKey: string) => `${BASE}/${encodeURIComponent(formKey)}`;

export async function fetchForm(formKey: string): Promise<LoadResult> {
  const res = await call(URL_FOR(formKey), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res) return { kind: 'network' };
  if (res.status === 404) return { kind: 'not_found' };
  if (res.status === 429) return { kind: 'rate_limited' };
  if (!res.ok) return { kind: 'server' };
  try {
    return { kind: 'ok', config: (await res.json()) as FormConfig };
  } catch {
    return { kind: 'server' };
  }
}

const FIELD_FOR_PATH: Record<string, FieldName> = {
  'body.contact.name': 'name',
  'body.contact.phone': 'phone',
  'body.contact.email': 'email',
  'body.message': 'message',
  'body.budget': 'budget',
  'body.consent': 'consent',
};

function fieldErrorsFrom(details: unknown): FieldErrors {
  const errors: FieldErrors = {};
  if (!Array.isArray(details)) return errors;
  for (const item of details as { path?: unknown; message?: unknown }[]) {
    const field = typeof item.path === 'string' ? FIELD_FOR_PATH[item.path] : undefined;
    if (field && typeof item.message === 'string' && !errors[field]) errors[field] = item.message;
  }
  return errors;
}

export async function submitForm(
  formKey: string,
  idempotencyKey: string,
  payload: SubmitPayload,
): Promise<SubmitResult> {
  const res = await call(`${URL_FOR(formKey)}/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(payload),
  });
  if (!res) return { kind: 'network' };
  if (res.ok) return { kind: 'ok' };
  if (res.status === 404) return { kind: 'not_found' };
  if (res.status === 429) return { kind: 'rate_limited' };
  if (res.status === 400) {
    const { code, details } = await readError(res);
    if (code === 'FORM_EXPIRED') return { kind: 'expired' };
    return { kind: 'invalid', fieldErrors: fieldErrorsFrom(details) };
  }
  return { kind: 'server' };
}

// One key per submit attempt (URL-safe, 26 characters, inside the server's 8-64 rule).
export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `j-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
