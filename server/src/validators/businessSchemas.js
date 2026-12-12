import { z } from 'zod';
import { MAX_KNOWLEDGE, TONES, VERTICALS } from '../models/Business.js';
import { paginationShape } from './common.js';

const optionalText = (max) => z.string().trim().min(1).max(max);
const httpUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => {
    try {
      return ['http:', 'https:'].includes(new URL(v).protocol);
    } catch {
      return false;
    }
  }, 'Must be an http(s) URL');

// Fields an admin sets at creation and an admin/owner may edit later. This list is the whole
// whitelist: ids, agencyId, form, meta (keys and secrets) and isArchived can never be sent here.
const profile = {
  name: z.string().trim().min(2).max(80),
  vertical: z.enum(VERTICALS),
  city: optionalText(80),
  serviceAreas: z.array(optionalText(60)).max(20),
  website: httpUrl,
  tone: z.enum(TONES),
  knowledge: z.string().max(MAX_KNOWLEDGE),
  whatsappDisplayNumber: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +919876543210'),
};

export const createBusinessBody = z.strictObject({
  ...profile,
  vertical: profile.vertical.optional(),
  city: profile.city.optional(),
  serviceAreas: profile.serviceAreas.optional(),
  website: profile.website.optional(),
  tone: profile.tone.optional(),
  knowledge: profile.knowledge.optional(),
  whatsappDisplayNumber: profile.whatsappDisplayNumber.optional(),
});

// PATCH: every field optional, `null` clears an optional field, and at least one is required.
const clearable = (schema) => schema.nullable().optional();
export const updateBusinessBody = z
  .strictObject({
    name: profile.name.optional(),
    vertical: profile.vertical.optional(),
    city: clearable(profile.city),
    serviceAreas: profile.serviceAreas.optional(),
    website: clearable(profile.website),
    tone: profile.tone.optional(),
    knowledge: clearable(profile.knowledge),
    whatsappDisplayNumber: clearable(profile.whatsappDisplayNumber),
  })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const listBusinessesQuery = z.strictObject({ ...paginationShape });
