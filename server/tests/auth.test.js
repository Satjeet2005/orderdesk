import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { hashToken, signRefreshToken } from '../src/utils/tokens.js';
import { refreshCookieOptions } from '../src/utils/cookies.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { registerUser, refreshCookie, validUser } from './helpers/auth.js';

const app = createApp();

beforeAll(async () => {
  await startDb();
  await User.init(); // make sure the unique email index exists before tests insert
});
afterAll(stopDb);
beforeEach(clearDb);

const post = (path, body) => request(app).post(`/api/v1/auth/${path}`).send(body);
const storedHash = async (email) =>
  (await User.findOne({ email }).select('+refreshTokenHash')).refreshTokenHash;
// Pretend the last rotation happened `ms` ago (used to step outside the 10 s grace window).
const backdateRotation = (email, ms) =>
  User.updateOne({ email }, { refreshRotatedAt: new Date(Date.now() - ms) });
const clearsCookie = (res) =>
  (res.headers['set-cookie'] ?? []).some((c) => c.startsWith('refreshToken=;'));

describe('POST /auth/register', () => {
  it('creates a customer, returns user + access token, sets a hardened refresh cookie', async () => {
    const res = await registerUser(app);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      name: 'Asha Rao',
      email: 'asha@example.com',
      role: 'customer',
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(typeof res.body.accessToken).toBe('string');

    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('refreshToken='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i); // only in production
  });

  it('stores a bcrypt password hash and a SHA-256 refresh hash, never the raw values', async () => {
    const res = await registerUser(app);
    const user = await User.findOne({ email: validUser.email }).select(
      '+passwordHash +refreshTokenHash',
    );
    expect(user.passwordHash).not.toBe(validUser.password);
    expect(await bcrypt.compare(validUser.password, user.passwordHash)).toBe(true);
    const token = refreshCookie(res).split('=')[1];
    expect(user.refreshTokenHash).toBe(hashToken(token));
  });

  it('access token payload contains only user id and role', async () => {
    const res = await registerUser(app);
    const payload = jwt.decode(res.body.accessToken);
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'role', 'sub']);
    expect(payload.sub).toBe(res.body.user.id);
    expect(payload.role).toBe('customer');
  });

  it('rejects a duplicate email with 409, case-insensitively', async () => {
    await registerUser(app);
    const res = await registerUser(app, { email: 'ASHA@Example.com' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(await User.countDocuments()).toBe(1);
  });

  it('enforces password rules', async () => {
    for (const password of ['short1', 'allletters', '12345678']) {
      const res = await registerUser(app, { password });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('cannot register as owner or staff: a role field is rejected and nothing is created', async () => {
    for (const role of ['owner', 'staff', 'customer']) {
      const res = await registerUser(app, { role });
      expect(res.status).toBe(400);
    }
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects operator objects and unknown fields', async () => {
    const res = await post('register', { ...validUser, email: { $ne: '' } });
    expect(res.status).toBe(400);
  });
});

describe('POST /auth/login', () => {
  beforeEach(() => registerUser(app));

  it('logs in with correct credentials (email is case-insensitive)', async () => {
    const res = await post('login', { email: 'Asha@Example.com', password: validUser.password });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(validUser.email);
    expect(refreshCookie(res)).toBeTruthy();
  });

  it('returns the identical 401 for a wrong password and an unknown email', async () => {
    const wrongPassword = await post('login', { email: validUser.email, password: 'Wrong1234' });
    const unknownEmail = await post('login', {
      email: 'nobody@example.com',
      password: 'Wrong1234',
    });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('still runs a bcrypt comparison when the email does not exist (timing equalization)', async () => {
    const spy = vi.spyOn(bcrypt, 'compare');
    await post('login', { email: 'nobody@example.com', password: 'Whatever1' });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('rejects NoSQL operator injection in the login body', async () => {
    const res = await post('login', { email: { $ne: '' }, password: { $ne: '' } });
    expect(res.status).toBe(400);
  });
});

describe('GET /auth/me', () => {
  it('returns the current user for a valid access token', async () => {
    const { body } = await registerUser(app);
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(validUser.email);
  });

  it('returns 401 if the account was deleted after the token was issued', async () => {
    const { body } = await registerUser(app);
    await User.deleteOne({ _id: body.user.id });
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('POST /auth/refresh (rotation)', () => {
  const refresh = (cookie) => {
    const req = request(app).post('/api/v1/auth/refresh');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  it('rotates: returns a new access token and a different refresh token, storing only the new hash', async () => {
    const first = await registerUser(app);
    const oldCookie = refreshCookie(first);

    const res = await refresh(oldCookie);
    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');

    const newCookie = refreshCookie(res);
    expect(newCookie).toBeTruthy();
    expect(newCookie).not.toBe(oldCookie);
    expect(await storedHash(validUser.email)).toBe(hashToken(newCookie.split('=')[1]));
  });

  it('lost race inside the grace window: 401 without revoking, and the winner keeps working', async () => {
    const first = await registerUser(app);
    const oldCookie = refreshCookie(first);
    const winner = await refresh(oldCookie);
    const winnerCookie = refreshCookie(winner);
    const hashBefore = await storedHash(validUser.email);

    const loser = await refresh(oldCookie); // e.g. a second tab that sent the old cookie
    expect(loser.status).toBe(401);
    expect(loser.body.error.code).toBe('UNAUTHENTICATED');
    // Shared cookie jar: clearing here would delete the winner's new cookie.
    expect(clearsCookie(loser)).toBe(false);
    expect(await storedHash(validUser.email)).toBe(hashBefore);

    expect((await refresh(winnerCookie)).status).toBe(200);
  });

  it('replay of the previous token after the grace window: 401, cookie cleared, session revoked', async () => {
    const first = await registerUser(app);
    const oldCookie = refreshCookie(first);
    const rotated = await refresh(oldCookie);
    const newCookie = refreshCookie(rotated);
    await backdateRotation(validUser.email, 11_000);

    const reuse = await refresh(oldCookie);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('UNAUTHENTICATED');
    const cleared = reuse.headers['set-cookie'].find((c) => c.startsWith('refreshToken=;'));
    expect(cleared).toMatch(/Path=\/api\/v1\/auth/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);

    // Hash wiped: even the legitimate newest token is now dead.
    expect(await storedHash(validUser.email)).toBeUndefined();
    expect((await refresh(newCookie)).status).toBe(401);
  });

  it('just inside the grace window (5 s) is still treated as a race, not theft', async () => {
    const first = await registerUser(app);
    const oldCookie = refreshCookie(first);
    const rotated = await refresh(oldCookie);
    await backdateRotation(validUser.email, 5_000);

    const res = await refresh(oldCookie);
    expect(res.status).toBe(401);
    expect(await storedHash(validUser.email)).toBe(hashToken(refreshCookie(rotated).split('=')[1]));
  });

  it('garbage or unknown tokens never wipe anyone’s session', async () => {
    const first = await registerUser(app);
    const cookie = refreshCookie(first);
    const hashBefore = await storedHash(validUser.email);
    const userId = first.body.user.id;

    // Not a JWT at all.
    expect((await refresh('refreshToken=garbage')).status).toBe(401);
    // Validly signed for this user, but never stored (unknown jti).
    const unknown = await refresh(`refreshToken=${signRefreshToken(userId)}`);
    expect(unknown.status).toBe(401);
    expect(clearsCookie(unknown)).toBe(false);
    // Validly signed for a user that does not exist.
    expect(
      (await refresh(`refreshToken=${signRefreshToken('64b7f0f0f0f0f0f0f0f0f0f0')}`)).status,
    ).toBe(401);

    expect(await storedHash(validUser.email)).toBe(hashBefore);
    expect((await refresh(cookie)).status).toBe(200); // the real session still works
  });

  it('two concurrent refreshes with the same token: exactly one wins and its session survives', async () => {
    const first = await registerUser(app);
    const cookie = refreshCookie(first);
    const results = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);

    const winner = results.find((r) => r.status === 200);
    const loser = results.find((r) => r.status === 401);
    expect(clearsCookie(loser)).toBe(false);
    expect((await refresh(refreshCookie(winner))).status).toBe(200);
  });

  it('returns 401 for a missing, garbage, or access-token-as-refresh cookie', async () => {
    const { body } = await registerUser(app);
    expect((await refresh(null)).status).toBe(401);
    expect((await refresh('refreshToken=garbage')).status).toBe(401);
    expect((await refresh(`refreshToken=${body.accessToken}`)).status).toBe(401);
  });
});

describe('POST /auth/logout', () => {
  it('returns 204, clears the cookie and the stored hash; the old refresh token stops working', async () => {
    const first = await registerUser(app);
    const cookie = refreshCookie(first);

    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(204);
    expect(res.headers['set-cookie'].some((c) => c.startsWith('refreshToken=;'))).toBe(true);
    expect(await storedHash(validUser.email)).toBeUndefined();

    const after = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(after.status).toBe(401);
  });

  it('returns 204 even without a cookie', async () => {
    const res = await request(app).post('/api/v1/auth/logout');
    expect(res.status).toBe(204);
  });
});

describe('/auth rate limiter', () => {
  it('returns 429 RATE_LIMITED on the 11th request within a minute when enabled', async () => {
    const limited = createApp({ enableRateLimits: true });
    let last;
    for (let i = 0; i < 11; i++) {
      // Empty body fails validation fast (400) but still counts toward the limit.
      last = await request(limited).post('/api/v1/auth/login').send({});
      if (i < 10) expect(last.status).toBe(400);
    }
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('refresh cookie options', () => {
  it('sets Secure only in production and always httpOnly, Lax, scoped to /api/v1/auth', () => {
    const prod = refreshCookieOptions({ isProduction: true, maxAgeDays: 7 });
    const dev = refreshCookieOptions({ isProduction: false, maxAgeDays: 7 });
    expect(prod).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/api/v1/auth',
    });
    expect(dev.secure).toBe(false);
    expect(prod.maxAge).toBe(7 * 24 * 60 * 60 * 1000);
  });
});
