import { z } from 'zod';

// Rejects Mongo operator injection: keys starting with "$" or containing ".".
export function hasUnsafeKey(value) {
  if (Array.isArray(value)) return value.some(hasUnsafeKey);
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, v]) => key.startsWith('$') || key.includes('.') || hasUnsafeKey(v),
    );
  }
  return false;
}

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

export const idParams = z.strictObject({ id: objectIdSchema });

// limit above 100 is clamped to 100 (not rejected), so meta.limit always reports what was used.
export const paginationShape = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .default(20)
    .transform((n) => Math.min(n, 100)),
};
