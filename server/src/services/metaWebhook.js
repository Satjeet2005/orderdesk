import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Business } from '../models/Business.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { createLead } from './leadIntake.js';
import { decryptSecret } from './secrets.js';

// The simulated Meta Lead Ads webhook (PRD 10.4). Verification is ONE function,
// verifyAndIngestMetaWebhook, used by the HTTP route and by the in-app simulator alike.
//
// Every failure looks the same from outside (same status, same body): an unknown business, a
// disabled or unconfigured integration, a missing or wrong signature and an unreadable body. The
// reason goes to the log as a short code only. Nothing from the body, the signature or the secret is
// ever logged.

export const SIGNATURE_HEADER = 'x-hub-signature-256';

export const rejected = () => new AppError('UNAUTHENTICATED', 'Webhook request rejected');
export const handshakeRejected = () => new AppError('FORBIDDEN', 'Webhook verification failed');

const DUMMY_SECRET = 'jawab-dummy-secret-so-that-failures-cost-the-same-work';
const hmac = (secret, raw) => crypto.createHmac('sha256', secret).update(raw).digest();
const sha = (text) => crypto.createHash('sha256').update(String(text)).digest();

/** "sha256=<hex>" of the HMAC-SHA256 of the raw bytes: what the sender puts in the header. */
export const signBody = (rawBody, secret) => `sha256=${hmac(secret, rawBody).toString('hex')}`;

/** Equal-length digests compared in constant time, so neither length nor content leaks. */
const safeEqualText = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

/** The header's 32 bytes, or null when it is missing or not "sha256=" plus 64 hex characters. */
function signatureBytes(headers) {
  const value = headers?.[SIGNATURE_HEADER];
  const m = typeof value === 'string' ? /^sha256=([0-9a-f]{64})$/i.exec(value) : null;
  return m ? Buffer.from(m[1], 'hex') : null;
}

const OBJECT_ID = /^[a-f\d]{24}$/i;
const findBusiness = (businessId, select) =>
  typeof businessId === 'string' && OBJECT_ID.test(businessId)
    ? Business.findOne({ _id: new mongoose.Types.ObjectId(businessId) })
        .select(select)
        .lean()
    : null;

// ---- handshake (GET) ---------------------------------------------------------------------------
const handshakeQuery = z.strictObject({
  'hub.mode': z.literal('subscribe'),
  'hub.verify_token': z.string().min(1).max(200),
  // Echoed back as text, so it is restricted to harmless characters.
  'hub.challenge': z.string().regex(/^[\w.-]{1,128}$/),
});

/** Returns the challenge to echo, or throws the one uniform 403. */
export async function verifyHandshake(businessId, query) {
  const parsed = handshakeQuery.safeParse(query);
  const business = await findBusiness(businessId, 'isArchived meta.verifyToken +meta.secretEnc');
  const enabled = Boolean(business && !business.isArchived && business.meta?.secretEnc);
  const tokenOk = safeEqualText(
    parsed.success ? parsed.data['hub.verify_token'] : '',
    business?.meta?.verifyToken ?? DUMMY_SECRET,
  );
  if (!parsed.success || !enabled || !tokenOk) throw handshakeRejected();
  return parsed.data['hub.challenge'];
}

// ---- payload (POST) ----------------------------------------------------------------------------
const text = (max) => z.string().max(max);
const leadgenValue = z.object({
  leadgen_id: z.string().trim().min(1).max(64),
  form_id: text(64).optional(),
  created_time: z.union([z.number(), text(40)]).optional(),
  campaign_name: text(200).optional(),
  ad_name: text(200).optional(),
  field_data: z.array(z.object({ name: text(100), values: z.array(text(1000)).max(10) })).max(50),
});
// Meta adds fields over time, so unknown keys are tolerated; every key we read is type-checked.
const payloadShape = z.object({
  object: z.literal('page'),
  entry: z
    .array(
      z.object({ changes: z.array(z.object({ field: text(40), value: z.unknown() })).max(20) }),
    )
    .min(1)
    .max(20),
});

const NAME_KEYS = new Set(['full_name', 'name']);
const PHONE_KEYS = new Set(['phone_number', 'phone', 'mobile', 'mobile_number']);
const EMAIL_KEYS = new Set(['email', 'email_address']);

/** One webhook `leadgen` value -> the input createLead takes. Pure. */
export function mapLeadgen(value) {
  let name = '';
  let phone;
  let email;
  const lines = [];
  for (const { name: rawName, values } of value.field_data) {
    const key = rawName.trim().toLowerCase();
    const joined = values.join(', ').trim();
    if (!joined) continue;
    if (NAME_KEYS.has(key)) name = name || joined;
    else if (key === 'first_name') name = `${joined} ${name}`.trim();
    else if (key === 'last_name') name = `${name} ${joined}`.trim();
    else if (PHONE_KEYS.has(key)) phone = phone ?? joined;
    else if (EMAIL_KEYS.has(key)) email = email ?? joined;
    else lines.push(`${rawName.trim().replace(/_/g, ' ')}: ${joined}`);
  }
  const validEmail = email && z.email().safeParse(email.trim()).success ? email : undefined;
  return {
    source: 'meta_ads_sim',
    externalId: value.leadgen_id,
    contact: { name: (name || 'Meta lead').slice(0, 80), phone, email: validEmail },
    message: lines.join('\n').slice(0, 2000),
    attribution: {
      utmSource: 'meta',
      utmMedium: 'paid_social',
      utmCampaign: value.campaign_name,
      utmContent: value.ad_name,
    },
  };
}

/**
 * @param {Buffer} rawBody  the bytes exactly as received (the signature covers these, not a re-serialised copy)
 * @param {Record<string,string|undefined>} headers  lower-cased header names
 * @param {string} businessId
 * @returns {{ received: number, created: number, duplicates: number, rejected: number }}
 * @throws AppError UNAUTHENTICATED: the same one for every kind of failure
 */
export async function verifyAndIngestMetaWebhook(
  rawBody,
  headers,
  businessId,
  { now = new Date() } = {},
) {
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.alloc(0);
  const business = await findBusiness(businessId, 'agencyId isArchived +meta.secretEnc');

  // The HMAC is computed in every case (with a dummy key when there is no usable secret), so a
  // failure costs about the same wherever it happens.
  let secret = DUMMY_SECRET;
  let usable = false;
  if (business && !business.isArchived && business.meta?.secretEnc) {
    try {
      secret = decryptSecret(business.meta.secretEnc);
      usable = true;
    } catch {
      secret = DUMMY_SECRET;
    }
  }
  const expected = hmac(secret, raw);
  const provided = signatureBytes(headers);
  const signatureOk =
    crypto.timingSafeEqual(expected, provided ?? Buffer.alloc(32)) && provided !== null;

  if (!usable || !signatureOk) {
    logger.warn(
      { reason: !usable ? 'integration_unavailable' : 'bad_signature' },
      'Meta webhook rejected',
    );
    throw rejected();
  }

  // Only now is the body trusted enough to be read.
  let changes;
  try {
    const payload = payloadShape.parse(JSON.parse(raw.toString('utf8')));
    changes = payload.entry
      .flatMap((e) => e.changes)
      .filter((c) => c.field === 'leadgen')
      .map((c) => leadgenValue.parse(c.value));
    if (changes.length > 50) throw new Error('too many');
  } catch {
    logger.warn({ reason: 'malformed_body' }, 'Meta webhook rejected');
    throw rejected();
  }

  const result = { received: changes.length, created: 0, duplicates: 0, rejected: 0 };
  const scope = { agencyId: business.agencyId, businessId: business._id };
  for (const value of changes) {
    try {
      const { created } = await createLead({ scope, now, ...mapLeadgen(value) });
      if (created) result.created += 1;
      else result.duplicates += 1;
    } catch {
      result.rejected += 1; // one bad lead does not lose the others; nothing about it is logged
    }
  }
  if (result.rejected > 0)
    logger.warn({ rejected: result.rejected }, 'Meta webhook leads rejected');
  return result;
}
