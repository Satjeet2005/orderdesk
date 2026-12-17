import { Business } from '../models/Business.js';
import { User } from '../models/User.js';

/**
 * The account as it is NOW in the database (a token cannot know that an account was deactivated,
 * its business archived, or a password change is pending). Shared by the HTTP account gate and the
 * socket handshake, so both apply the same rules.
 *
 * @returns {Promise<{ account: object|null, problem: null|'inactive'|'archived'|'password_change' }>}
 *   `account` is set when the user exists and is active (even when `problem` is 'archived' or
 *   'password_change'); role and tenant ids come from here, never from the token.
 */
export async function loadLiveAccount(userId) {
  const account = await User.findById(userId)
    .select('role agencyId businessId isActive mustChangePassword')
    .lean();
  if (!account?.isActive) return { account: null, problem: 'inactive' };
  if (account.businessId) {
    const business = await Business.findById(account.businessId).select('isArchived').lean();
    if (!business || business.isArchived) return { account, problem: 'archived' };
  }
  if (account.mustChangePassword) return { account, problem: 'password_change' };
  return { account, problem: null };
}

export const toSessionUser = (account) => ({
  id: String(account._id),
  role: account.role,
  agencyId: String(account.agencyId),
  businessId: account.businessId ? String(account.businessId) : null,
});
