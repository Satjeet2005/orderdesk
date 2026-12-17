import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { Agency } from '../models/Agency.js';
import { Business } from '../models/Business.js';
import { User } from '../models/User.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../utils/AppError.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  hashesMatch,
} from '../utils/tokens.js';

const BCRYPT_COST = 10;
// Compared against when the email is unknown so response time does not reveal registered emails.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_COST);

// Refresh tokens replaced less than this long ago are treated as a lost race between tabs.
export const REFRESH_GRACE_MS = 10_000;

// A refresh rejected without touching the session or the cookie. The browser cookie jar is
// shared by all tabs, so clearing it here could delete the winner's freshly rotated cookie.
export class StaleRefreshError extends AppError {
  constructor() {
    super('UNAUTHENTICATED', 'Invalid or expired session');
  }
}

const invalidCredentials = () => new AppError('UNAUTHENTICATED', 'Invalid email or password');
const invalidSession = () => new AppError('UNAUTHENTICATED', 'Invalid or expired session');

export const toPublicUser = (user) => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
  agencyId: user.agencyId.toString(),
  businessId: user.businessId ? user.businessId.toString() : null,
  mustChangePassword: user.mustChangePassword,
  isDemoAccount: user.isDemoAccount,
});

const accessTokenFor = (user) =>
  signAccessToken({
    id: user._id.toString(),
    role: user.role,
    agencyId: user.agencyId.toString(),
    businessId: user.businessId ? user.businessId.toString() : null,
  });

// An account may sign in or refresh only while it is active and, for business roles, while its
// business is not archived. (accountGate applies the same rule to every API request.)
async function canSignIn(user) {
  if (!user.isActive) return false;
  if (!user.businessId) return true;
  const business = await Business.findById(user.businessId).select('isArchived').lean();
  return Boolean(business) && !business.isArchived;
}

async function startSession(user) {
  const id = user._id.toString();
  const accessToken = accessTokenFor(user);
  const refreshToken = signRefreshToken(id);
  await User.updateOne(
    { _id: user._id },
    {
      $set: { refreshTokenHash: hashToken(refreshToken) },
      $unset: { previousRefreshTokenHash: 1, refreshRotatedAt: 1 },
    },
  );
  return { user: toPublicUser(user), accessToken, refreshToken };
}

const slugify = (name) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)}-${crypto.randomBytes(3).toString('hex')}`;

/**
 * Creates an agency and its first agency_admin. Always an admin: the role and the agency are
 * never taken from input. No transaction (a single-node test database has none), so this is a
 * compensating cleanup: create the agency, then the admin; if any later step fails, delete
 * whatever was created, so a failed signup never leaves an orphan agency behind.
 */
export async function registerAgency({ name, agencyName, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const agency = await Agency.create({
    name: agencyName,
    slug: slugify(agencyName),
    isSandbox: env.DEMO_MODE,
  });

  let user;
  try {
    user = await User.create({
      name,
      email,
      passwordHash,
      role: 'agency_admin',
      agencyId: agency._id,
      businessId: null,
    });
    await Agency.updateOne({ _id: agency._id }, { createdBy: user._id });
    return await startSession(user);
  } catch (err) {
    const cleanup = await Promise.allSettled([
      Agency.deleteOne({ _id: agency._id }),
      user ? User.deleteOne({ _id: user._id }) : Promise.resolve(),
    ]);
    if (cleanup.some((r) => r.status === 'rejected')) {
      logger.error({ agencyId: String(agency._id) }, 'Agency signup cleanup failed');
    }
    // The unique index is the real guard against duplicate emails (also under races). One email
    // belongs to one account, so it cannot be reused under a second agency.
    if (err?.code === 11000) throw new AppError('CONFLICT', 'Email already registered');
    throw err;
  }
}

export async function login({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  // Wrong password, unknown email and a disabled account all look identical to the caller.
  if (!user || !ok || !(await canSignIn(user))) throw invalidCredentials();
  return startSession(user);
}

const SESSION_FIELDS = '+refreshTokenHash +previousRefreshTokenHash +refreshRotatedAt';

const revokeSession = (userId) =>
  User.updateOne(
    { _id: userId },
    { $unset: { refreshTokenHash: 1, previousRefreshTokenHash: 1, refreshRotatedAt: 1 } },
  );

// The presented token is not the current one. Decide what that means:
// - the token we just replaced, within the grace window: a lost race between tabs. Reject,
//   but leave the winner's session and cookie alone.
// - the token we just replaced, after the grace window: replay of a stale token. Treat as
//   theft and revoke the session.
// - anything else (older or never stored): reject only. An unknown token must never be
//   able to wipe someone's session.
async function rejectStale(user, presentedHash) {
  const isPrevious =
    user.previousRefreshTokenHash && hashesMatch(user.previousRefreshTokenHash, presentedHash);
  if (!isPrevious) throw new StaleRefreshError();

  const age = Date.now() - (user.refreshRotatedAt?.getTime() ?? 0);
  if (age <= REFRESH_GRACE_MS) throw new StaleRefreshError();

  await revokeSession(user._id);
  throw invalidSession();
}

// Rotation with compare-and-swap: the update only succeeds if the stored hash is still
// the hash of the presented token, so of two concurrent refreshes exactly one wins.
export async function refresh(token) {
  if (!token) throw invalidSession();

  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    throw invalidSession(); // garbage or expired: no user is identified, nothing is wiped
  }

  const oldHash = hashToken(token);
  const user = await User.findById(payload.sub).select(SESSION_FIELDS);
  if (!user) throw invalidSession();

  if (!user.refreshTokenHash || !hashesMatch(user.refreshTokenHash, oldHash)) {
    return rejectStale(user, oldHash);
  }

  const refreshToken = signRefreshToken(user._id.toString());
  const updated = await User.findOneAndUpdate(
    { _id: user._id, refreshTokenHash: oldHash },
    {
      refreshTokenHash: hashToken(refreshToken),
      previousRefreshTokenHash: oldHash,
      refreshRotatedAt: new Date(),
    },
    { returnDocument: 'after' },
  );

  if (!updated) {
    // Lost the compare-and-swap: someone rotated first. Re-read to classify.
    const fresh = await User.findById(user._id).select(SESSION_FIELDS);
    if (!fresh) throw invalidSession();
    return rejectStale(fresh, oldHash);
  }

  // Role and tenant ids are re-read from the database, so changes apply at the next refresh.
  // A deactivated user (or one whose business was archived) gets no new access token.
  if (!(await canSignIn(updated))) {
    await revokeSession(updated._id);
    throw invalidSession();
  }
  return { accessToken: accessTokenFor(updated), refreshToken };
}

// Only revokes if the cookie's token is the current one, so a stale stolen token cannot log you out.
export async function logout(token) {
  if (!token) return;
  try {
    const payload = verifyRefreshToken(token);
    await User.updateOne(
      { _id: payload.sub, refreshTokenHash: hashToken(token) },
      { $unset: { refreshTokenHash: 1, previousRefreshTokenHash: 1, refreshRotatedAt: 1 } },
    );
  } catch {
    // Invalid or expired cookie: nothing to revoke.
  }
}

// Sets a new password for the logged-in user, clears the must-change flag, and ends every other
// session: the stored refresh hash is replaced by a fresh one for THIS session only, so refresh
// tokens held by other devices stop working. Their access tokens live out their 15 minutes.
export async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw invalidSession();

  // Demo logins are shared publicly, so visitors must not be able to lock each other out.
  if (env.DEMO_MODE && user.isDemoAccount) {
    throw new AppError('FORBIDDEN', 'Demo accounts cannot change their password');
  }

  // 400, not 401: the client treats 401 as "session expired" and would log the user out.
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', [
      { path: 'body.currentPassword', message: 'Current password is incorrect' },
    ]);
  }
  if (currentPassword === newPassword) {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', [
      { path: 'body.newPassword', message: 'New password must be different' },
    ]);
  }

  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  user.mustChangePassword = false;
  await user.save();
  return startSession(user);
}

export async function getMe(id) {
  const user = await User.findById(id);
  if (!user) throw new AppError('UNAUTHENTICATED', 'Account no longer exists');
  return toPublicUser(user);
}
