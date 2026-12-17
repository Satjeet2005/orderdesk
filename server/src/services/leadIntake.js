import { z } from 'zod';
import {
  DEMO_PHONE_PATTERN,
  Lead,
  LEAD_SOURCES,
  MANUAL_CHANNELS,
  MAX_MESSAGE,
  TIMELINES,
} from '../models/Lead.js';
import { AppError } from '../utils/AppError.js';
import { normalizePhone } from '../utils/phone.js';
import { evaluateSpam } from './spamRules.js';
import { emitLeadCreated } from '../sockets/events.js';
import { scheduleTriage } from './ai/triageScheduling.js';

function demoBlockPhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  const candidate = `+${digits}`;
  return digits.length === 12 && DEMO_PHONE_PATTERN.test(candidate) ? candidate : null;
}

const DUPLICATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// Cuts instead of rejecting: attribution comes from a hostile page URL and must never block a lead.
const bounded = (max) =>
  z
    .string()
    .trim()
    .transform((v) => v.slice(0, max))
    .optional();

const attributionInput = z
  .object({
    pageUrl: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v && /^https?:\/\//i.test(v) ? v.slice(0, 500) : undefined)),
    utmSource: bounded(100),
    utmMedium: bounded(100),
    utmCampaign: bounded(100),
    utmContent: bounded(100),
    referrerHost: bounded(100),
  })
  .partial();

const intakeInput = z.object({
  source: z.enum(LEAD_SOURCES),
  externalId: z.string().trim().min(1).max(128).optional(),
  manualChannel: z.enum(MANUAL_CHANNELS).optional(),
  contact: z.object({
    name: z.string().trim().min(1).max(80),
    phone: z.string().max(60).optional(),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional(),
  }),
  message: z.string().max(MAX_MESSAGE).optional(),
  formAnswers: z
    .object({
      budget: z.string().trim().max(40).optional(),
      timeline: z.enum(TIMELINES).optional(),
    })
    .optional(),
  attribution: attributionInput.optional(),
  consent: z.object({ given: z.boolean(), textVersion: z.number().int().min(1) }).optional(),
  honeypotFilled: z.boolean().optional(),
  tooFast: z.boolean().optional(),
  createdBy: z.any().optional(),
  assignedTo: z.any().optional(),
});

const compact = (obj) =>
  obj && Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== ''));

/**
 * The single door every lead comes in through (PRD 9.1).
 * `scope` is `{ agencyId, businessId }`, always decided by server code, never by the request body.
 * Returns `{ lead, created }`. A replay of the same (business, source, externalId) returns the
 * existing lead with `created: false`, also when two requests race (the unique index decides).
 */
export async function createLead({ scope, now = new Date(), ...input }) {
  const parsed = intakeInput.safeParse(input);
  if (!parsed.success) {
    // Paths only: never echo submitted values (they are personal data).
    throw new AppError(
      'VALIDATION_ERROR',
      'Invalid lead',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  const data = parsed.data;
  const { businessId, agencyId } = scope;

  if (data.externalId) {
    const existing = await Lead.findOne({
      businessId,
      source: data.source,
      externalId: data.externalId,
    });
    if (existing) return { lead: existing, created: false };
  }

  const rawPhone = data.contact.phone?.trim() || undefined;
  // The simulated Meta source may carry numbers from the reserved fictional block (+91 00000 xxxxx);
  // they are real in no phone network, so the lead is flagged demo and no link is ever built for it.
  const demoPhone = data.source === 'meta_ads_sim' ? demoBlockPhone(rawPhone) : null;
  const phone = demoPhone ?? (rawPhone ? normalizePhone(rawPhone) : null);
  const email = data.contact.email;
  const message = data.message?.trim() ?? '';

  const spam = evaluateSpam({
    honeypotFilled: data.honeypotFilled,
    tooFast: data.tooFast,
    message,
    phoneValid: Boolean(phone),
    hasEmail: Boolean(email),
  });

  // Same number in the same business within 30 days: link to the newest earlier lead. Never merged.
  let duplicateOf = null;
  if (phone) {
    const earlier = await Lead.findOne({
      businessId,
      'contact.phone': phone,
      createdAt: { $gte: new Date(now.getTime() - DUPLICATE_WINDOW_MS), $lte: now },
    })
      .sort({ createdAt: -1 })
      .select('_id')
      .lean();
    duplicateOf = earlier?._id ?? null;
  }

  const doc = {
    agencyId,
    businessId,
    source: data.source,
    externalId: data.externalId,
    manualChannel: data.source === 'manual' ? data.manualChannel : undefined,
    attribution: compact(data.attribution),
    contact: compact({
      name: data.contact.name,
      phone: phone ?? undefined,
      phoneRaw: !phone ? rawPhone : undefined,
      email,
      isDemo: demoPhone ? true : undefined,
    }),
    message,
    formAnswers: compact(data.formAnswers),
    consent: data.consent ? { ...data.consent, at: now } : undefined,
    status: 'new',
    statusHistory: [{ status: 'new', at: now, by: data.createdBy ?? null }],
    assignedTo: data.assignedTo ?? null,
    isSpam: spam.isSpam,
    spamReason: spam.reason,
    duplicateOf,
    // Rule spam is not sent to AI. The job worker (Sprint 2) picks up 'pending' leads.
    ai: spam.isSpam
      ? { status: 'skipped', isSpam: true, spamReason: spam.reason }
      : { status: 'pending' },
    createdAt: now,
  };
  if (doc.formAnswers && Object.keys(doc.formAnswers).length === 0) delete doc.formAnswers;
  if (doc.attribution && Object.keys(doc.attribution).length === 0) delete doc.attribution;

  try {
    const lead = await Lead.create(doc);
    emitLeadCreated(lead); // after the write succeeded; never throws
    // Never part of saving the lead: if scheduling fails, the sweeper finds the pending lead later.
    if (lead.ai?.status === 'pending') {
      const { code } = await scheduleTriage(lead, { now });
      // The stored lead says skipped; the document we hand back must say the same.
      if (code === 'not_configured' || code === 'ai_not_enabled') {
        lead.set({ 'ai.status': 'skipped', 'ai.error': code });
      }
    }
    return { lead, created: true };
  } catch (err) {
    if (err?.code === 11000 && data.externalId) {
      const existing = await Lead.findOne({
        businessId,
        source: data.source,
        externalId: data.externalId,
      });
      if (existing) return { lead: existing, created: false };
    }
    if (err?.name === 'ValidationError') {
      throw new AppError(
        'VALIDATION_ERROR',
        'Invalid lead',
        Object.keys(err.errors).map((path) => ({ path, message: err.errors[path].kind })),
      );
    }
    throw err;
  }
}
