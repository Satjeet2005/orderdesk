import { z } from 'zod';

// What the model may return for triage. Strict: unknown keys fail. No nulls (they make the
// provider's schema subset awkward), so "nothing" is a neutral value: '' / 0 / -1 / 'unknown'.
// Gemini ignores minLength/maxLength, so the limits here are what really enforce them.

const text = (max) => z.string().max(max);
const LANGS = ['en', 'hi', 'hinglish', 'pa', 'other'];
const INTENTS = ['buy', 'rent', 'sell', 'book', 'enquire', 'other'];
const TIMELINES = ['immediate', 'within_3_months', 'later', 'unknown'];
const PROPERTY_TYPES = ['flat', 'house', 'plot', 'commercial', 'other', 'none'];

const MAX_PAISE = 500 * 10_000_000 * 100; // 500 crore

const common = {
  language: z.enum(LANGS),
  intent: z.enum(INTENTS),
  timeline: z.enum(TIMELINES),
  budgetMinPaise: z.number().int().min(0).max(MAX_PAISE),
  budgetMaxPaise: z.number().int().min(0).max(MAX_PAISE),
  locations: z.array(text(60)).max(5),
  requirement: text(120),
  summary: text(240),
  isSpam: z.boolean(),
  spamReason: text(100),
  evidence: z.strictObject({
    intent: text(160),
    timeline: text(160),
    budget: text(160),
    location: text(160),
    requirement: text(160),
  }),
};

const verticalFields = {
  real_estate: {
    propertyType: z.enum(PROPERTY_TYPES),
    bedrooms: z.number().int().min(-1).max(10),
  },
  clinic: { treatment: text(80), preferredDate: text(10) },
  coaching: { course: text(80), studentClass: text(20) },
  generic: {},
};

export function buildTriageSchema(vertical) {
  const fields = verticalFields[vertical] ?? verticalFields.generic;
  const zod = z.strictObject({ ...common, ...fields });
  const jsonSchema = z.toJSONSchema(zod);
  delete jsonSchema.$schema; // the provider's schema subset does not take it
  return { zod, jsonSchema, verticalKeys: Object.keys(fields) };
}
