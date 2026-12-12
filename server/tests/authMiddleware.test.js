import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import { authenticate, optionalAuth } from '../src/middleware/authenticate.js';
import { requireRole } from '../src/middleware/requireRole.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { signRefreshToken } from '../src/utils/tokens.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';

const app = express();
app.get('/private', authenticate, (req, res) => res.json({ user: req.user }));
app.get('/owner-only', authenticate, requireRole('business_owner'), (req, res) =>
  res.json({ ok: true }),
);
app.get(
  '/staff-or-owner',
  authenticate,
  requireRole('business_staff', 'business_owner'),
  (_req, res) => res.json({ ok: true }),
);
app.get('/public', optionalAuth, (req, res) => res.json({ user: req.user ?? null }));
app.get('/misconfigured', requireRole('business_owner'), (_req, res) => res.json({ ok: true }));
app.use(errorHandler);

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const get = (path, header) => {
  const req = request(app).get(path);
  return header ? req.set('Authorization', header) : req;
};

const ID = '64b7f0f0f0f0f0f0f0f0f0f0';
const AGENCY = '64b7f0f0f0f0f0f0f0f0f0f1';
const BUSINESS = '64b7f0f0f0f0f0f0f0f0f0f2';
const sign = (claims, options = {}) =>
  jwt.sign(claims, process.env.JWT_ACCESS_SECRET, { subject: ID, expiresIn: 60, ...options });

describe('authenticate', () => {
  it('attaches req.user = { id, role, agencyId, businessId } for a valid token', async () => {
    const owner = await createUserWithRole('business_owner');
    const res = await get('/private', owner.authHeader);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: owner.user._id.toString(),
      role: 'business_owner',
      agencyId: owner.agency._id.toString(),
      businessId: owner.business._id.toString(),
    });
  });

  it('an agency admin has businessId null', async () => {
    const admin = await createUserWithRole('agency_admin');
    const res = await get('/private', admin.authHeader);
    expect(res.body.user.businessId).toBeNull();
    expect(res.body.user.agencyId).toBe(admin.agency._id.toString());
  });

  it('rejects missing, malformed, expired, wrong-secret and refresh tokens with 401', async () => {
    const expired = sign(
      { role: 'business_owner', agencyId: AGENCY, businessId: BUSINESS },
      { expiresIn: -10 },
    );
    const wrongSecret = jwt.sign(
      { role: 'business_owner', agencyId: AGENCY, businessId: BUSINESS },
      'some-other-secret-0123456789',
      { subject: ID },
    );
    const unsigned = jwt.sign(
      { role: 'business_owner', agencyId: AGENCY, businessId: BUSINESS },
      '',
      { algorithm: 'none', subject: ID },
    );

    const headers = [
      undefined,
      'Basic abc',
      'Bearer',
      'Bearer not.a.jwt',
      `Bearer ${expired}`,
      `Bearer ${wrongSecret}`,
      `Bearer ${unsigned}`,
      `Bearer ${signRefreshToken(ID)}`,
    ];
    for (const header of headers) {
      const res = await get('/private', header);
      expect(res.status, String(header)).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('rejects tokens with a missing, wrong-typed or inconsistent tenant claim', async () => {
    const bad = {
      'old-format token, no agencyId': { role: 'business_owner' },
      'unknown role': { role: 'god', agencyId: AGENCY, businessId: null },
      'legacy role names': { role: 'owner', agencyId: AGENCY, businessId: BUSINESS },
      'agencyId not a string': { role: 'agency_admin', agencyId: 5, businessId: null },
      'business role without businessId': { role: 'business_staff', agencyId: AGENCY },
      'business role with null businessId': {
        role: 'business_staff',
        agencyId: AGENCY,
        businessId: null,
      },
      'admin with a businessId': { role: 'agency_admin', agencyId: AGENCY, businessId: BUSINESS },
      'admin with businessId missing (not null)': { role: 'agency_admin', agencyId: AGENCY },
    };
    for (const [label, claims] of Object.entries(bad)) {
      const res = await get('/private', `Bearer ${sign(claims)}`);
      expect(res.status, label).toBe(401);
      expect(res.body.error.code, label).toBe('UNAUTHENTICATED');
    }
  });
});

describe('requireRole', () => {
  it('allows the listed role and returns 403 for others', async () => {
    const owner = await createUserWithRole('business_owner');
    const staff = await createUserWithRole('business_staff');
    const admin = await createUserWithRole('agency_admin');

    expect((await get('/owner-only', owner.authHeader)).status).toBe(200);
    for (const other of [staff, admin]) {
      const res = await get('/owner-only', other.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('supports several roles', async () => {
    const staff = await createUserWithRole('business_staff');
    const admin = await createUserWithRole('agency_admin');
    expect((await get('/staff-or-owner', staff.authHeader)).status).toBe(200);
    expect((await get('/staff-or-owner', admin.authHeader)).status).toBe(403);
  });

  it('returns 401 (not a crash) if used without authenticate', async () => {
    expect((await get('/misconfigured')).status).toBe(401);
  });
});

describe('optionalAuth', () => {
  it('continues as a guest when no token is sent', async () => {
    const res = await get('/public');
    expect(res.status).toBe(200);
    expect(res.body.user).toBeNull();
  });

  it('attaches the user when a valid token is sent', async () => {
    const staff = await createUserWithRole('business_staff');
    const res = await get('/public', staff.authHeader);
    expect(res.body.user).toMatchObject({
      id: staff.user._id.toString(),
      role: 'business_staff',
      businessId: staff.business._id.toString(),
    });
  });

  it('returns 401 for a present-but-invalid token instead of silently treating it as a guest', async () => {
    const res = await get('/public', 'Bearer garbage');
    expect(res.status).toBe(401);
  });
});
