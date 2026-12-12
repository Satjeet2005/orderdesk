import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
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
});

async function startSession(user) {
  const id = user._id.toString();
  const accessToken = signAccessToken({ id, role: user.role });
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

export async function register({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  let user;
  try {
    // Role is never taken from input: new accounts are always customers.
    user = await User.create({ name, email, passwordHash, role: 'customer' });
  } catch (err) {
    // The unique index is the real guard against duplicate emails (also under races).
    if (err?.code === 11000) throw new AppError('CONFLICT', 'Email already registered');
    throw err;
  }
  return startSession(user);
}

export async function login({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw invalidCredentials();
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
    { new: true },
  );

  if (!updated) {
    // Lost the compare-and-swap: someone rotated first. Re-read to classify.
    const fresh = await User.findById(user._id).select(SESSION_FIELDS);
    if (!fresh) throw invalidSession();
    return rejectStale(fresh, oldHash);
  }

  // Role is re-read from the database, so role changes apply at the next refresh.
  const accessToken = signAccessToken({ id: updated._id.toString(), role: updated.role });
  return { accessToken, refreshToken };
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

export async function getMe(id) {
  const user = await User.findById(id);
  if (!user) throw new AppError('UNAUTHENTICATED', 'Account no longer exists');
  return toPublicUser(user);
}
