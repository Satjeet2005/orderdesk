import { disconnectUserSockets } from '../sockets/events.js';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { buildMeta, skipFor } from '../utils/pagination.js';
import { generateTempPassword } from '../utils/tempPassword.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { toUserDto } from './dto.js';
import { resolveBusiness, scopeFor, tenantFilter } from './tenancy.js';

const BCRYPT_COST = 10;
const userNotFound = () => new AppError('NOT_FOUND', 'User not found');
const forbidden = (message) => new AppError('FORBIDDEN', message);

// Admins list their whole agency (optionally one business); an owner lists their own business.
// Naming a business outside the caller's scope is a 404, like anywhere else.
export async function listUsers(user, { page, limit, businessId }) {
  assertCapability(user, 'users:manage');
  const filter = tenantFilter(user);
  if (businessId) filter.businessId = (await resolveBusiness(user, businessId))._id;

  const [items, total] = await Promise.all([
    User.find(filter).sort({ name: 1, _id: 1 }).skip(skipFor({ page, limit })).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  return { data: items.map(toUserDto), meta: buildMeta({ page, limit, total }) };
}

/**
 * Creates an owner or staff user with a server-generated temporary password, returned ONCE.
 * The business comes from the caller's scope (owner) or from the validated body (admin, checked
 * to belong to the admin's agency, else 404). The agency is always the caller's.
 */
export async function createUser(user, input) {
  assertCapability(user, 'users:manage');
  const business = await resolveBusiness(user, user.businessId ? undefined : input.businessId);
  if (business.isArchived) throw new AppError('CONFLICT', 'This business is archived');

  const temporaryPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_COST);
  let created;
  try {
    created = await User.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: input.role,
      agencyId: user.agencyId,
      businessId: business._id,
      mustChangePassword: true,
    });
  } catch (err) {
    if (err?.code === 11000) throw new AppError('CONFLICT', 'Email already registered');
    throw err;
  }
  return { user: toUserDto(created.toObject()), temporaryPassword };
}

// Who may deactivate whom: admins and owners manage business users only (never admins, and an
// owner never another owner), and nobody deactivates themselves.
export async function deactivateUser(actor, id) {
  const target = await User.findOne(tenantFilter(actor, { _id: id })).lean();
  if (!target) throw userNotFound();
  assertCapability(actor, 'users:manage');

  if (String(target._id) === actor.id) throw forbidden('You cannot deactivate your own account');
  if (target.role === 'agency_admin') throw forbidden('Agency admins cannot be deactivated here');
  if (actor.role === 'business_owner' && target.role !== 'business_staff') {
    throw forbidden('Owners can only deactivate staff');
  }
  if (env.DEMO_MODE && target.isDemoAccount) throw forbidden('Demo accounts cannot be deactivated');

  // Also drop the refresh hashes: the account gate stops access tokens at once, and this stops
  // the refresh token from minting new ones.
  const updated = await User.findOneAndUpdate(
    { _id: target._id, ...scopeFor(actor) },
    {
      $set: { isActive: false },
      $unset: { refreshTokenHash: 1, previousRefreshTokenHash: 1, refreshRotatedAt: 1 },
    },
    { returnDocument: 'after' },
  ).lean();
  disconnectUserSockets(target._id);
  return toUserDto(updated);
}
