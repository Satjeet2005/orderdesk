import { Business } from '../models/Business.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authenticate } from './authenticate.js';

const unauthenticated = () => new AppError('UNAUTHENTICATED', 'Authentication required');

/**
 * Checks the account's CURRENT state on every request (one indexed user read, plus one business
 * read for business roles). The access token alone cannot know that an account was deactivated,
 * its business archived, or a password change is pending, and waiting up to 15 minutes for the
 * token to expire is too slow. Rules:
 *  - inactive or deleted user                      -> 401
 *  - user of an archived business                  -> 401 (treated like an inactive account)
 *  - mustChangePassword, unless the route allows it -> 403 PASSWORD_CHANGE_REQUIRED
 * Role and tenant ids are taken from the database, not the token, so changes apply immediately.
 */
export function accountGate({ allowPasswordChangePending = false } = {}) {
  const gate = asyncHandler(async (req, _res, next) => {
    const account = await User.findById(req.user.id)
      .select('role agencyId businessId isActive mustChangePassword')
      .lean();
    if (!account?.isActive) throw unauthenticated();

    if (account.businessId) {
      const business = await Business.findById(account.businessId).select('isArchived').lean();
      if (!business || business.isArchived) throw unauthenticated();
    }

    if (account.mustChangePassword && !allowPasswordChangePending) {
      throw new AppError('PASSWORD_CHANGE_REQUIRED', 'You must change your password first');
    }

    req.user = {
      id: String(account._id),
      role: account.role,
      agencyId: String(account.agencyId),
      businessId: account.businessId ? String(account.businessId) : null,
    };
    next();
  });
  // Markers so the route-structure test can see which guards a route really has.
  gate.isAccountGate = true;
  gate.allowPasswordChangePending = allowPasswordChangePending;
  return gate;
}

// The normal guard for every logged-in route: valid token, then a live account check.
export const protect = (options) => [authenticate, accountGate(options)];
