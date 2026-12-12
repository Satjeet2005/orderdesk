import { Business } from '../models/Business.js';
import { AppError } from '../utils/AppError.js';

// One factory, so "exists but not yours" and "does not exist" produce the identical response.
export const businessNotFound = () => new AppError('NOT_FOUND', 'Business not found');

/** The scope a user's data lives in: the agency, plus the business for business roles. */
export function scopeFor(user) {
  return user.businessId
    ? { agencyId: user.agencyId, businessId: user.businessId }
    : { agencyId: user.agencyId };
}

/** Merges the user's scope into a query filter. Scope always wins over `extra`. */
export const tenantFilter = (user, extra = {}) => ({ ...extra, ...scopeFor(user) });

/**
 * Finds the business a request is about, inside the user's scope.
 * - agency_admin: any business of their own agency (anything else is 404)
 * - business roles: always their own business; naming a different one is 404
 * Returns the lean business document, archived or not (callers decide what to do with it).
 */
export async function resolveBusiness(user, requestedBusinessId) {
  const id = requestedBusinessId ?? user.businessId;
  if (!id || !/^[a-f\d]{24}$/i.test(String(id))) throw businessNotFound();
  if (user.businessId && String(id) !== String(user.businessId)) throw businessNotFound();

  const business = await Business.findOne({ _id: id, agencyId: user.agencyId }).lean();
  if (!business) throw businessNotFound();
  return business;
}
