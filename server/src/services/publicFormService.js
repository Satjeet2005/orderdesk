import { env } from '../config/env.js';
import { Business } from '../models/Business.js';
import { Lead } from '../models/Lead.js';
import { AppError } from '../utils/AppError.js';
import { createLead } from './leadIntake.js';
import { checkRenderToken, issueRenderToken } from './renderToken.js';

// One identical response for unknown, disabled and archived forms: a visitor cannot tell them apart.
export const formNotFound = () => new AppError('NOT_FOUND', 'Form not found');

export const defaultConsentText = (businessName) =>
  `I agree that ${businessName} may contact me about my enquiry by phone, WhatsApp or email.`;

/** The business behind a public form key, or null when unknown, disabled or archived. */
export const findPublicBusiness = (formKey) =>
  Business.findOne({ 'form.publicKey': formKey, 'form.isEnabled': true, isArchived: false })
    .select('name vertical agencyId form')
    .lean();

/**
 * Everything the public page needs. No ids: only display data plus the signed render token.
 * `demo: true` appears only while DEMO_MODE is on (the page then asks visitors not to type real
 * personal details); it is part of a VALID form's response, so unknown keys stay identical 404s.
 */
export function getFormConfig(business, now = new Date(), demo = env.DEMO_MODE) {
  return {
    ...(demo && { demo: true }),
    business: { name: business.name, vertical: business.vertical },
    form: {
      askBudget: business.form.askBudget,
      askTimeline: business.form.askTimeline,
      consentText: business.form.consentText || defaultConsentText(business.name),
      consentVersion: business.form.consentVersion,
    },
    renderToken: issueRenderToken(business.form.publicKey, now),
  };
}

/**
 * @returns {{ created: boolean }}
 * Replays (same Idempotency-Key) answer first, before the token is examined, so a retry that
 * arrives after the token expired still succeeds and never creates a second lead.
 */
export async function submitForm({ business, idempotencyKey, body, now = new Date() }) {
  const formKey = business.form.publicKey;
  const scope = { agencyId: business.agencyId, businessId: business._id };

  const replay = await Lead.exists({
    businessId: business._id,
    source: 'web_form',
    externalId: idempotencyKey,
  });
  if (replay) return { created: false };

  const token = checkRenderToken(body.renderToken, formKey, now);
  if (token.status === 'expired') {
    throw new AppError('FORM_EXPIRED', 'This form has expired. Please try again.');
  }
  if (token.status === 'invalid') {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', [
      { path: 'body.renderToken', message: 'Invalid form session. Reload the page.' },
    ]);
  }
  // The visitor saw some version of the consent text; accept 1..current and store what they saw.
  if (body.consentVersion > business.form.consentVersion) {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', [
      { path: 'body.consentVersion', message: 'Unknown consent version' },
    ]);
  }

  const { created } = await createLead({
    scope,
    now,
    source: 'web_form',
    externalId: idempotencyKey,
    contact: body.contact,
    message: body.message,
    // Only what the business asks for is kept.
    formAnswers: {
      budget: business.form.askBudget ? body.budget : undefined,
      timeline: business.form.askTimeline ? body.timeline : undefined,
    },
    attribution: body.attribution,
    consent: { given: true, textVersion: body.consentVersion },
    honeypotFilled: Boolean(body.companyUrl?.trim()),
    // Too fast is decided from the server-signed token, never from a client timestamp.
    tooFast: token.tooFast,
  });
  return { created };
}
