import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { ROLES } from '../models/User.js';

const unauthenticated = () => new AppError('UNAUTHENTICATED', 'Authentication required');

function readUser(req) {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthenticated();
  try {
    const payload = verifyAccessToken(token);
    if (!payload.sub || !ROLES.includes(payload.role)) throw unauthenticated();
    return { id: payload.sub, role: payload.role };
  } catch {
    throw unauthenticated();
  }
}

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
