import { z } from 'zod';
import { ORDER_STATUSES } from '../models/Order.js';
import { objectIdSchema, paginationShape } from './common.js';

const MAX_LINES = 30;

// Only what the customer may choose. Prices, total, status, customerId and version are
// computed or set by the server, so strict schemas reject them if a client sends them.
const line = z.strictObject({
  // Lowercased so "ABC…" and "abc…" (the same ObjectId) count as duplicates.
  menuItemId: objectIdSchema.transform((id) => id.toLowerCase()),
  qty: z.number().int().min(1).max(20),
});

export const createOrderBody = z.strictObject({
  items: z
    .array(line)
    .min(1, 'An order needs at least one item')
    .max(MAX_LINES, `At most ${MAX_LINES} lines per order`)
    .refine(
      (lines) => new Set(lines.map((l) => l.menuItemId)).size === lines.length,
      'Duplicate menuItemId lines are not allowed; combine them into one line',
    ),
  notes: z.string().trim().max(200).optional(),
});

export const idempotencyHeaders = z.looseObject({
  'idempotency-key': z
    .string({ error: 'Idempotency-Key header is required' })
    .min(8, 'Idempotency-Key must be 8-64 characters')
    .max(64, 'Idempotency-Key must be 8-64 characters'),
});

export const mineQuery = z.strictObject({
  ...paginationShape,
  status: z.enum(ORDER_STATUSES).optional(),
});
