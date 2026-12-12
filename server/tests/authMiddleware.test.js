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
app.get('/owner-only', authenticate, requireRole('owner'), (req, res) => res.json({ ok: true }));
app.get('/staff-or-owner', authenticate, requireRole('staff', 'owner'), (_req, res) =>
  res.json({ ok: true }),
);
app.get('/public', optionalAuth, (req, res) => res.json({ user: req.user ?? null }));
app.get('/misconfigured', requireRole('owner'), (_req, res) => res.json({ ok: true }));
app.use(errorHandler);

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const get = (path, header) => {
  const req = request(app).get(path);
  return header ? req.set('Authorization', header) : req;
};

describe('authenticate', () => {
  it('attaches req.user = { id, role } for a valid token', async () => {
    const { user, authHeader } = await createUserWithRole('customer');
    const res = await get('/private', authHeader);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: user._id.toString(), role: 'customer' });
  });

  it('rejects missing, malformed, expired, wrong-secret and refresh tokens with 401', async () => {
    const id = '64b7f0f0f0f0f0f0f0f0f0f0';
    const expired = jwt.sign({ role: 'customer' }, process.env.JWT_ACCESS_SECRET, {
      subject: id,
      expiresIn: -10,
    });
    const wrongSecret = jwt.sign({ role: 'owner' }, 'some-other-secret-0123456789', {
      subject: id,
    });
    const unsigned = jwt.sign({ role: 'owner' }, '', { algorithm: 'none', subject: id });

    const headers = [
      undefined,
      'Basic abc',
      'Bearer',
      'Bearer not.a.jwt',
      `Bearer ${expired}`,
      `Bearer ${wrongSecret}`,
      `Bearer ${unsigned}`,
      `Bearer ${signRefreshToken(id)}`,
      `Bearer ${jwt.sign({ role: 'god' }, process.env.JWT_ACCESS_SECRET, { subject: id })}`,
    ];
    for (const header of headers) {
      const res = await get('/private', header);
      expect(res.status, String(header)).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
  });
});

describe('requireRole', () => {
  it('allows the listed role and returns 403 for others', async () => {
    const owner = await createUserWithRole('owner');
    const staff = await createUserWithRole('staff');
    const customer = await createUserWithRole('customer');

    expect((await get('/owner-only', owner.authHeader)).status).toBe(200);
    for (const other of [staff, customer]) {
      const res = await get('/owner-only', other.authHeader);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('supports several roles', async () => {
    const staff = await createUserWithRole('staff');
    const customer = await createUserWithRole('customer');
    expect((await get('/staff-or-owner', staff.authHeader)).status).toBe(200);
    expect((await get('/staff-or-owner', customer.authHeader)).status).toBe(403);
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
    const staff = await createUserWithRole('staff');
    const res = await get('/public', staff.authHeader);
    expect(res.body.user).toEqual({ id: staff.user._id.toString(), role: 'staff' });
  });

  it('returns 401 for a present-but-invalid token instead of silently treating it as a guest', async () => {
    const res = await get('/public', 'Bearer garbage');
    expect(res.status).toBe(401);
  });
});
