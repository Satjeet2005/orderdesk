import { z } from 'zod';
import { TIMELINES } from '../models/Lead.js';
import { emptyBody, emptyQuery } from './authSchemas.js';

export { emptyBody, emptyQuery };

// Empty strings from an untouched form field mean "not given".
const optionalText = (max) =>
  z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(max).optional());

export const formKeyParams = z.strictObject({ formKey: z.string().min(1).max(64) });

export const idempotencyHeaders = z.looseObject({
  'idempotency-key': z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,64}$/, 'Idempotency-Key must be 8 to 64 URL-safe characters'),
});

// Attribution values are cut to their real limits inside leadIntake; here we only stop huge input.
const attribution = z.strictObject({
  pageUrl: z.string().max(2000).optional(),
  utmSource: z.string().max(500).optional(),
  utmMedium: z.string().max(500).optional(),
  utmCampaign: z.string().max(500).optional(),
  referrerHost: z.string().max(500).optional(),
});

export const submissionBody = z.strictObject({
  contact: z.strictObject({
    name: z.string().trim().min(1).max(80),
    phone: z.string().trim().min(1).max(30),
    email: optionalText(254),
  }),
  message: z.string().trim().min(1).max(2000),
  budget: optionalText(40),
  timeline: z.preprocess((v) => (v === '' ? undefined : v), z.enum(TIMELINES).optional()),
  consent: z.literal(true, 'Consent is required'),
  consentVersion: z.number().int().min(1).max(100000),
  // The signed token from GET /public/forms/:formKey (never a client timestamp).
  renderToken: z.string().min(1).max(400),
  // Honeypot: a field real people never see. Any value marks the lead as spam, so it is not
  // length-limited to a reject.
  companyUrl: z.string().max(5000).optional(),
  attribution: attribution.optional(),
});
