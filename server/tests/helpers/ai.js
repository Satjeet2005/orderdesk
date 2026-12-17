import { env } from '../../src/config/env.js';
import { Agency } from '../../src/models/Agency.js';
import { Business } from '../../src/models/Business.js';
import { Lead } from '../../src/models/Lead.js';
import { LlmError } from '../../src/services/ai/llmService.js';

// Fictional data only: names, numbers and places here are made up.
export const MESSAGE = '2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye';

/** Config with a key and the free tier, instant calls, so tests control one thing at a time. */
export const aiConfig = (over = {}) => ({
  ...env,
  GEMINI_API_KEY: 'test-key-not-real',
  GEMINI_TIER: 'free',
  AI_MIN_INTERVAL_MS: 0,
  AI_DAILY_CALLS_GLOBAL: 100_000,
  AI_DAILY_CALLS_PER_AGENCY: 100,
  AI_DEMO_RESERVE: 10,
  ...over,
});

let n = 0;
export async function aiFixture({
  agency: agencyOver = { isDemo: true },
  business: businessOver = {},
  lead: leadOver = {},
} = {}) {
  n += 1;
  const agency = await Agency.create({
    name: `AI Agency ${n}`,
    slug: `ai-agency-${n}`,
    ...agencyOver,
  });
  const business = await Business.create({
    agencyId: agency._id,
    name: `AI Business ${n}`,
    vertical: 'real_estate',
    city: 'Mohali',
    serviceAreas: ['Sector 70', 'Zirakpur'],
    whatsappDisplayNumber: '+911234567890',
    website: 'https://www.sunrisehomes.example',
    knowledge: '2BHK flats start at 55 lakh. Site visits are free, every day 10am to 6pm.',
    ...businessOver,
  });
  const lead = await Lead.create({
    agencyId: agency._id,
    businessId: business._id,
    source: 'web_form',
    contact: { name: 'Test Person', phone: '+919876543210', email: 'test.person@example.com' },
    message: MESSAGE,
    consent: { given: true, at: new Date(), textVersion: 1 },
    ...leadOver,
  });
  return { agency, business, lead };
}

export const jobFor = (lead, over = {}) => ({
  _id: 'job-1',
  type: 'triage_lead',
  agencyId: lead.agencyId,
  payload: { leadId: String(lead._id), origin: 'public' },
  attempts: 1,
  maxAttempts: 4,
  ...over,
});

/** A valid triage answer for MESSAGE and a real-estate business. */
export const triageOutput = (over = {}) => ({
  language: 'hinglish',
  intent: 'buy',
  timeline: 'immediate',
  budgetMinPaise: 0,
  budgetMaxPaise: 6_000_000_00,
  locations: ['Sector 70'],
  requirement: '2BHK flat',
  propertyType: 'flat',
  bedrooms: 2,
  summary: 'Wants a 2BHK flat near Sector 70, budget up to 60 lakh, wants it soon.',
  isSpam: false,
  spamReason: '',
  evidence: {
    intent: 'chahiye',
    timeline: 'jaldi',
    budget: '60 lakh tak',
    location: 'Sector 70',
    requirement: '2BHK',
  },
  ...over,
});

/**
 * A stand-in for generateJson. `steps` are answers in order: a plain object is returned as the
 * model's JSON, a function gets `(request)` and may return an object or throw, an LlmError is thrown.
 * `calls` records every request it was given (system, parts, schema).
 */
export function fakeLlm(...steps) {
  const calls = [];
  const llm = async (request) => {
    calls.push(request);
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    const value = typeof step === 'function' ? await step(request, calls.length) : step;
    if (value instanceof Error) throw value;
    return { json: value, model: 'fake-model', inputTokens: 100, outputTokens: 40 };
  };
  llm.calls = calls;
  return llm;
}

export const llmError = (code, opts) => new LlmError(code, opts);
export const blockBody = (parts, label = 'lead_input') => {
  const m = new RegExp(
    `^<<<BEGIN ${label} (B[0-9a-f]{24})>>>\\n([\\s\\S]*)\\n<<<END ${label} \\1>>>$`,
  ).exec(parts[0]);
  return m ? { boundary: m[1], body: m[2] } : null;
};

/** A valid reply answer for MESSAGE (Hinglish, WhatsApp). */
export const replyOutput = (over = {}) => ({
  text: 'Namaste Test! Hamare 2BHK flats 55 lakh se shuru hote hain. Site visit free hai, roz 10am se 6pm. Kab aana chahenge?',
  language: 'hinglish',
  usedFacts: ['2BHK flats start at 55 lakh', 'Site visits are free'],
  ...over,
});
