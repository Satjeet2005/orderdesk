import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { BUSINESS_ROLES, ROLES } from '../config/constants.js';

const unauthenticated = () => new AppError('UNAUTHENTICATED', 'Authentication required');

// Token claims must be complete and consistent: a token issued before tenancy existed (no
// agencyId) or one that mixes an admin with a business id is rejected outright.
function claimsToUser(payload) {
  const { sub, role, agencyId, businessId } = payload;
  if (!sub || !ROLES.includes(role) || typeof agencyId !== 'string' || !agencyId) return null;
  if (BUSINESS_ROLES.includes(role) && (typeof businessId !== 'string' || !businessId)) return null;
  if (role === 'agency_admin' && businessId !== null) return null;
  return { id: sub, role, agencyId, businessId };
}

function readUser(req) {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthenticated();
  try {
    const user = claimsToUser(verifyAccessToken(token));
    if (!user) throw unauthenticated();
    return user;
  } catch {
    throw unauthenticated();
  }
}

// Checks the token only (no database). Routes also need accountGate; use `protect` for both.
export function authenticate(req, _res, next) {
  try {
    const user = readUser(req);
    if (!user) throw unauthenticated();
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// No token: continue as guest. A token that is present but invalid is still a 401, so the
// client's refresh-and-retry logic kicks in instead of silently downgrading to guest.
export function optionalAuth(req, _res, next) {
  try {
    const user = readUser(req);
    if (user) req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// Markers so the route-structure test can see which guards a route really has.
authenticate.isAuthenticate = true;
