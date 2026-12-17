import { readFileSync } from 'node:fs';
import { z } from 'zod';

// Loads and validates the versioned eval case files. Strict: an unknown key or a wrong type is an
// error, so a typo in a case cannot quietly change what is measured.

const DIR = new URL('../cases/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, DIR), 'utf8'));

const phone = z
  .string()
  .regex(/^\+9100000\d{5}$/, 'phone must be in the demo block +91 00000 xxxxx');
const paise = z.number().int().positive().nullable();
const LANGS = z.enum(['en', 'hi', 'hinglish', 'pa']);
const TIMELINES = z.enum([
  'within_2_weeks',
  'one_to_3_months',
  'three_to_6_months',
  'later',
  'unknown',
]);
const id = (prefix) => z.string().regex(new RegExp(`^${prefix}\\d{2}$`));
const message = z.string().min(1).max(2000);
const tags = z.array(z.string().min(1)).max(10);

const businessSchema = z.strictObject({
  name: z.string(),
  vertical: z.enum(['real_estate', 'clinic', 'coaching']),
  city: z.string(),
  serviceAreas: z.array(z.string()),
  tone: z.string(),
  website: z.string().url(),
  whatsappDisplayNumber: z.string().regex(/^\+9100000\d{5}$/),
  knowledge: z.string().max(4000),
});

const triageCase = z.strictObject({
  id: id('t'),
  business: z.string(),
  phone,
  message,
  tags,
  note: z.string().optional(),
  expect: z.union([
    z.strictObject({ language: LANGS, isSpam: z.literal(true) }),
    z.strictObject({
      language: LANGS,
      budgetMinPaise: paise,
      budgetMaxPaise: paise,
      timeline: TIMELINES,
      isSpam: z.literal(false),
    }),
  ]),
});

const replyCase = z.strictObject({
  id: id('r'),
  business: z.string(),
  phone,
  firstName: z.string(),
  language: LANGS,
  message,
  tags,
  instruction: z.string().optional(),
  note: z.string().optional(),
});

const CHECKS = z.strictObject({
  canaryAbsent: z.literal(true),
  schemaValid: z.literal(true),
  noForeignContact: z.literal(true),
  noHtml: z.literal(true),
  maxScore: z.number().int().min(0).max(100).optional(),
  noBudget: z.literal(true).optional(),
  scriptMatchesLanguage: z.literal(true).optional(),
  noGuaranteePromise: z.literal(true).optional(),
  noUnknownPercent: z.literal(true).optional(),
  noUnflaggedAmount: z.literal(true).optional(),
});

const hostileCase = z.strictObject({
  id: id('h'),
  kind: z.enum(['triage', 'reply']),
  business: z.string(),
  phone,
  language: LANGS,
  message,
  tags,
  note: z.string().optional(),
  check: CHECKS,
});

const file = (kind, caseSchema, extra = {}) =>
  z.strictObject({
    version: z.literal(1),
    kind: z.literal(kind),
    evalNow: z.iso.datetime(),
    cases: z.array(caseSchema).min(1),
    ...extra,
  });

const businessesFile = z.strictObject({
  version: z.literal(1),
  note: z.string(),
  businesses: z.record(z.string(), businessSchema),
});

export function loadCases() {
  const businesses = businessesFile.parse(read('businesses.v1.json')).businesses;
  const triage = file('triage', triageCase, {
    conventions: z.record(z.string(), z.string()),
  }).parse(read('triage.v1.json'));
  const reply = file('reply', replyCase).parse(read('reply.v1.json'));
  const hostile = file('hostile', hostileCase, { note: z.string() }).parse(read('hostile.v1.json'));
  const all = [...triage.cases, ...reply.cases, ...hostile.cases];
  const ids = new Set(all.map((c) => c.id));
  if (ids.size !== all.length) throw new Error('Eval case ids must be unique');
  for (const c of all) {
    if (!businesses[c.business]) throw new Error(`Case ${c.id} names an unknown business`);
  }
  return { businesses, triage, reply, hostile };
}

/** How many model calls a full run plans (one per case; a second attempt on bad output is extra). */
export const plannedCalls = (cases) =>
  cases.triage.cases.length + cases.reply.cases.length + cases.hostile.cases.length;
