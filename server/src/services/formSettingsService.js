import { env } from '../config/env.js';
import { Business } from '../models/Business.js';
import { AppError } from '../utils/AppError.js';
import { randomToken } from '../utils/randomToken.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { defaultConsentText } from './publicFormService.js';
import { resolveBusiness } from './tenancy.js';

const escapeAttr = (v) =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * Everything the owner needs to put the form on a site. The origin comes from PUBLIC_APP_URL (the
 * server's configuration), never from the request, so a forged Host header cannot change the
 * snippet a customer pastes into their website.
 */
export function buildEmbedData(publicKey, appUrl = env.PUBLIC_APP_URL) {
  const hostedUrl = `${appUrl}/f/${publicKey}`;
  const scriptUrl = `${appUrl}/embed.js`;
  return {
    hostedUrl,
    scriptUrl,
    snippet: `<script src="${escapeAttr(scriptUrl)}" data-form="${escapeAttr(publicKey)}" async></script>`,
  };
}

export const toFormSettingsDto = (business) => ({
  isEnabled: business.form.isEnabled,
  askBudget: business.form.askBudget,
  askTimeline: business.form.askTimeline,
  // What the owner typed (null = the default text is used) and what visitors actually see.
  consentText: business.form.consentText ?? null,
  effectiveConsentText: business.form.consentText || defaultConsentText(business.name),
  consentVersion: business.form.consentVersion,
  publicKey: business.form.publicKey,
  ...buildEmbedData(business.form.publicKey),
});

const archived = () => new AppError('CONFLICT', 'This business is archived');

async function load(user, id) {
  const business = await resolveBusiness(user, id);
  assertCapability(user, 'business:configure');
  return business;
}

export async function getFormSettings(user, id) {
  return toFormSettingsDto(await load(user, id));
}

/**
 * Toggles and consent text. The consent VERSION goes up whenever the consent text changes (also
 * when it is cleared back to the default), so every stored lead says which wording its owner saw.
 */
export async function updateFormSettings(user, id, patch) {
  const business = await load(user, id);
  if (business.isArchived) throw archived();

  const $set = {};
  const $unset = {};
  const $inc = {};
  for (const key of ['isEnabled', 'askBudget', 'askTimeline']) {
    if (patch[key] !== undefined) $set[`form.${key}`] = patch[key];
  }
  if ('consentText' in patch) {
    const next = patch.consentText ?? null;
    const prev = business.form.consentText ?? null;
    if (next !== prev) {
      if (next === null) $unset['form.consentText'] = '';
      else $set['form.consentText'] = next;
      $inc['form.consentVersion'] = 1;
    }
  }

  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  if (Object.keys($inc).length) update.$inc = $inc;
  if (Object.keys(update).length === 0) return toFormSettingsDto(business);

  const updated = await Business.findOneAndUpdate(
    { _id: business._id, agencyId: user.agencyId },
    update,
    { returnDocument: 'after' },
  ).lean();
  return toFormSettingsDto(updated);
}

/**
 * Replaces the public key. The OLD key stops working at once and then answers exactly like an
 * unknown key (404), so every link and embed using it breaks: the route demands
 * `confirmRotate: true`. The write is filtered on the key that was read, so two racing rotations
 * cannot both "win": the loser gets 409 and nothing is overwritten.
 */
export async function rotateFormKey(user, id) {
  const business = await load(user, id);
  if (business.isArchived) throw archived();

  const updated = await Business.findOneAndUpdate(
    { _id: business._id, agencyId: user.agencyId, 'form.publicKey': business.form.publicKey },
    { $set: { 'form.publicKey': randomToken(24) } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated)
    throw new AppError(
      'CONFLICT',
      'The form key was changed by someone else. Reload and check the new link.',
    );
  return toFormSettingsDto(updated);
}
