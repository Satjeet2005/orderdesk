import { env } from '../config/env.js';
import { Business } from '../models/Business.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { AppError } from '../utils/AppError.js';
import { randomToken } from '../utils/randomToken.js';
import { buildSimulatedPayload, META_SIM_LABEL } from './metaSim.js';
import { SIGNATURE_HEADER, signBody, verifyAndIngestMetaWebhook } from './metaWebhook.js';
import { decryptSecret, encryptSecret, SecretsError } from './secrets.js';
import { resolveBusiness } from './tenancy.js';

// Integration settings (owner and admin). The webhook secret is shown ONCE, in the response that
// creates or replaces it; every other response carries only a masked hint.

const configure = async (user, id) => {
  const business = await resolveBusiness(user, id); // 404 first, then the capability
  assertCapability(user, 'business:configure');
  return business;
};

const archived = () => new AppError('CONFLICT', 'This business is archived');
const notConfigured = () => new AppError('CONFLICT', 'Create the webhook secret first');
const secretsUnavailable = () =>
  new AppError('INTERNAL', 'Webhook secrets are not available on this server');

async function readSecret(businessId) {
  const doc = await Business.findOne({ _id: businessId }).select('+meta.secretEnc').lean();
  return doc?.meta?.secretEnc ?? null;
}

/** "••••" and the last four characters: enough to tell two secrets apart, useless to guess one. */
function hintOf(stored) {
  if (!stored) return null;
  try {
    return `••••••••${decryptSecret(stored).slice(-4)}`;
  } catch {
    return '••••••••';
  }
}

export async function toMetaSettings(business) {
  const stored = await readSecret(business._id);
  const path = `/api/v1/webhooks/meta-sim/${business._id}`;
  return {
    provider: 'meta_ads_sim',
    label: META_SIM_LABEL,
    simulated: true,
    webhookPath: path,
    webhookUrl: env.PUBLIC_API_URL ? `${env.PUBLIC_API_URL}${path}` : null,
    verifyToken: business.meta.verifyToken,
    configured: Boolean(stored),
    secretHint: hintOf(stored),
    secretRotatedAt: business.meta.secretRotatedAt ?? null,
  };
}

export async function getMetaSettings(user, id) {
  return toMetaSettings(await configure(user, id));
}

/**
 * Creates the first secret or replaces it, and returns it ONCE. The write is filtered on the
 * rotation time that was read, so two racing rotations cannot both win (the loser gets 409).
 */
export async function rotateMetaSecret(user, id, { now = new Date() } = {}) {
  const business = await configure(user, id);
  if (business.isArchived) throw archived();

  const secret = `whsec_${randomToken(32)}`;
  let stored;
  try {
    stored = encryptSecret(secret);
  } catch (err) {
    if (err instanceof SecretsError) throw secretsUnavailable();
    throw err;
  }
  const updated = await Business.findOneAndUpdate(
    {
      _id: business._id,
      agencyId: user.agencyId,
      'meta.secretRotatedAt': business.meta.secretRotatedAt ?? null,
    },
    { $set: { 'meta.secretEnc': stored, 'meta.secretRotatedAt': now } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) {
    throw new AppError('CONFLICT', 'The webhook secret was changed by someone else. Reload first.');
  }
  return { ...(await toMetaSettings(updated)), secret };
}

/**
 * "Send a test lead": builds a realistic payload, signs it with the business's decrypted secret and
 * hands the raw bytes and the header to verifyAndIngestMetaWebhook, the same function the real
 * route calls. No shortcut around the verification.
 */
export async function simulateMetaLead(
  user,
  id,
  { template, leadgenId } = {},
  { now = new Date() } = {},
) {
  const business = await configure(user, id);
  if (business.isArchived) throw archived();
  const stored = await readSecret(business._id);
  if (!stored) throw notConfigured();
  let secret;
  try {
    secret = decryptSecret(stored);
  } catch {
    throw secretsUnavailable();
  }
  const raw = Buffer.from(
    JSON.stringify(buildSimulatedPayload({ leadgenId, template, now })),
    'utf8',
  );
  const headers = { [SIGNATURE_HEADER]: signBody(raw, secret) };
  const result = await verifyAndIngestMetaWebhook(raw, headers, String(business._id), { now });
  return { simulated: true, label: META_SIM_LABEL, ...result };
}
