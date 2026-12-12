import type { NormalizedApiError } from '../../lib/apiError';

/** A failure the user cannot fix by editing the form: show it as a toast. */
export function isServerProblem(error: NormalizedApiError): boolean {
  return error.code === 'NETWORK_ERROR' || (error.status ?? 0) >= 500;
}

export interface FieldErrors {
  fieldErrors: Partial<Record<string, string>>;
  /** Messages that did not belong to any known field. */
  leftover: string[];
}

// The server reports validation problems as details: [{ path: "body.email", message }].
// Returns the messages that belong to one of `fields`, keyed by field name.
export function extractFieldErrors(details: unknown, fields: readonly string[]): FieldErrors {
  const result: FieldErrors = { fieldErrors: {}, leftover: [] };
  if (!Array.isArray(details)) return result;

  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const { path, message } = item as { path?: unknown; message?: unknown };
    if (typeof message !== 'string') continue;

    const field = typeof path === 'string' ? path.replace(/^body\./, '').split('.')[0] : undefined;
    if (field && fields.includes(field)) {
      result.fieldErrors[field] ??= message; // keep the first message per field
    } else {
      result.leftover.push(message);
    }
  }
  return result;
}
