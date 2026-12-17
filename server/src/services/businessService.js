import { disconnectBusinessSockets } from '../sockets/events.js';
import { CAPABILITIES } from '../config/constants.js';
import { Business } from '../models/Business.js';
import { AppError } from '../utils/AppError.js';
import { buildMeta, skipFor } from '../utils/pagination.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { toBusinessDto, toBusinessSummaryDto } from './dto.js';
import { resolveBusiness } from './tenancy.js';

const canConfigure = (user) => CAPABILITIES['business:configure'].includes(user.role);
const archivedError = () => new AppError('CONFLICT', 'This business is archived');

// Admins see every non-archived business of their agency; business users see only their own.
// Archived businesses are hidden from lists (an admin can still open one by id).
export async function listBusinesses(user, { page, limit }) {
  const filter = { agencyId: user.agencyId, isArchived: false };
  if (user.businessId) filter._id = user.businessId;

  const [items, total] = await Promise.all([
    Business.find(filter)
      .sort({ name: 1, _id: 1 })
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .lean(),
    Business.countDocuments(filter),
  ]);
  return { data: items.map(toBusinessSummaryDto), meta: buildMeta({ page, limit, total }) };
}

export async function createBusiness(user, input) {
  assertCapability(user, 'business:create');
  const business = await Business.create({ ...input, agencyId: user.agencyId });
  return toBusinessDto(business.toObject(), { canConfigure: canConfigure(user) });
}

// Resolve inside the caller's scope first (404 for anything foreign), then check the capability.
export async function getBusiness(user, id) {
  const business = await resolveBusiness(user, id);
  assertCapability(user, 'business:view');
  return toBusinessDto(business, { canConfigure: canConfigure(user) });
}

export async function updateBusiness(user, id, patch) {
  const business = await resolveBusiness(user, id);
  assertCapability(user, 'business:configure');
  if (business.isArchived) throw archivedError();

  // `null` clears an optional field; everything else is a plain $set.
  const $set = {};
  const $unset = {};
  for (const [key, value] of Object.entries(patch)) (value === null ? $unset : $set)[key] = value;

  const updated = await Business.findOneAndUpdate(
    { _id: business._id, agencyId: user.agencyId },
    { ...(Object.keys($set).length && { $set }), ...(Object.keys($unset).length && { $unset }) },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return toBusinessDto(updated, { canConfigure: canConfigure(user) });
}

// Archiving is one-way in Sprint 0 and idempotent. Its users are blocked at the account gate.
export async function archiveBusiness(user, id) {
  const business = await resolveBusiness(user, id);
  assertCapability(user, 'business:archive');
  const updated = await Business.findOneAndUpdate(
    { _id: business._id, agencyId: user.agencyId },
    { $set: { isArchived: true } },
    { returnDocument: 'after' },
  ).lean();
  disconnectBusinessSockets(updated._id); // its people leave the real-time rooms at once
  return toBusinessDto(updated, { canConfigure: canConfigure(user) });
}
