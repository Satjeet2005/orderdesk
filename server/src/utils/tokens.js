import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ALGORITHM = 'HS256';

// Access token carries only the user id (sub), role and tenant ids. businessId is null for
// agency admins. Nothing else: no email, name or flags.
export function signAccessToken({ id, role, agencyId, businessId = null }) {
  return jwt.sign({ role, agencyId, businessId }, env.JWT_ACCESS_SECRET, {
    subject: id,
    expiresIn: env.ACCESS_TOKEN_TTL,
    algorithm: ALGORITHM,
  });
}

// jti makes every refresh token unique, even two issued in the same second;
// without it a rotated token could equal the old one and reuse detection would break.
export function signRefreshToken(id) {
  return jwt.sign({}, env.JWT_REFRESH_SECRET, {
    subject: id,
    jwtid: crypto.randomUUID(),
    expiresIn: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60,
    algorithm: ALGORITHM,
  });
}

export const verifyAccessToken = (token) =>
  jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: [ALGORITHM] });

export const verifyRefreshToken = (token) =>
  jwt.verify(token, env.JWT_REFRESH_SECRET, { algorithms: [ALGORITHM] });

// SHA-256, not bcrypt: bcrypt truncates input at 72 bytes and JWT prefixes are near-identical.
export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function hashesMatch(a, b) {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}
