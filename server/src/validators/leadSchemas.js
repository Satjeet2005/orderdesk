import { z } from 'zod';
import {
  LANGUAGES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LOST_REASONS,
  MANUAL_CHANNELS,
  MAX_NOTE_TEXT,
  MAX_TAGS,
  MAX_WON_VALUE_PAISE,
  TIMELINES,
  URGENCIES,
} from '../models/Lead.js';
import { objectIdSchema, paginationShape } from './common.js';

// ?status=new or ?status=new&status=contacted
const many = (values) =>
  z.preprocess(
    (v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]),
    z.array(z.enum(values)).min(1).max(values.length).optional(),
  );

const isoDate = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()])
  .transform((v) => new Date(v));

export const listLeadsQuery = z.strictObject({
  ...paginationShape,
  status: many(LEAD_STATUSES),
  urgency: many(URGENCIES),
  source: many(LEAD_SOURCES),
  language: many(LANGUAGES),
  assignedTo: z.union([objectIdSchema, z.literal('unassigned')]).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  // Spam is hidden unless asked for.
  spam: z.enum(['hide', 'only', 'include']).default('hide'),
  duplicate: z.literal('true').optional(),
  // Awaiting first reply: still new and never answered (a call log or a first move counts as an answer).
  awaiting: z.literal('true').optional(),
  // At least 2 characters, so one letter can never scan the whole inbox.
  q: z.string().trim().min(2).max(100).optional(),
  sort: z.enum(['hot', 'newest', 'oldest_awaiting']).default('hot'),
});

const blankToUndefined = (schema) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const createLeadBody = z.strictObject({
  contact: z.strictObject({
    name: z.string().trim().min(1).max(80),
    phone: blankToUndefined(z.string().trim().max(30)),
    email: blankToUndefined(z.string().trim().toLowerCase().max(254).pipe(z.email())),
  }),
  message: blankToUndefined(z.string().trim().max(2000)),
  assignedTo: objectIdSchema.nullable().optional(),
  // How it reached the business (the lead's source stays "manual"), and what the person said.
  channel: blankToUndefined(z.enum(MANUAL_CHANNELS)),
  budget: blankToUndefined(z.string().trim().max(40)),
  timeline: blankToUndefined(z.enum(TIMELINES)),
});

// Optional: lets the screen retry a lost response without making a second lead (stored as externalId).
export const createLeadHeaders = z.looseObject({
  'idempotency-key': z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,64}$/, 'Idempotency-Key must be 8 to 64 URL-safe characters')
    .optional(),
});

const tags = z
  .array(z.string().trim().min(1).max(40))
  .max(MAX_TAGS)
  .refine(
    (t) => new Set(t.map((x) => x.toLowerCase())).size === t.length,
    'Tags must be different',
  );

// The WHOLE list of things PATCH can change. Status goes through the transition route only.
export const updateLeadBody = z
  .strictObject({
    assignedTo: objectIdSchema.nullable().optional(),
    tags: tags.optional(),
    nextFollowUpAt: z
      .union([z.iso.datetime({ offset: true }).transform((v) => new Date(v)), z.null()])
      .optional(),
    isSpam: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Send at least one field to change');

export const noteBody = z.strictObject({
  type: z.enum(['note', 'call']),
  text: z.string().trim().min(1).max(MAX_NOTE_TEXT),
});

export const noteParams = z.strictObject({ id: objectIdSchema, noteId: objectIdSchema });

// A move to `lost` needs a reason; a value only makes sense on `won`; the version is mandatory.
export const transitionBody = z
  .strictObject({
    to: z.enum(LEAD_STATUSES),
    expectedVersion: z.number().int().min(0),
    lostReason: z.enum(LOST_REASONS).optional(),
    wonValuePaise: z.number().int().min(0).max(MAX_WON_VALUE_PAISE).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.to === 'lost' && !b.lostReason) {
      ctx.addIssue({ code: 'custom', path: ['lostReason'], message: 'A lost lead needs a reason' });
    }
    if (b.to !== 'lost' && b.lostReason) {
      ctx.addIssue({
        code: 'custom',
        path: ['lostReason'],
        message: 'A reason only applies to lost',
      });
    }
    if (b.to !== 'won' && b.wonValuePaise !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['wonValuePaise'],
        message: 'A value only applies to won',
      });
    }
  });
