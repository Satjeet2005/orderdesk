import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole, loginAs, refreshCookie } from './helpers/auth.js';
import { api as makeApi, buildWorld } from './helpers/world.js';
import request from 'supertest';

const app = createApp();
const api = makeApi(app);
let w;

beforeAll(async () => {
  await startDb();
  await User.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
});

const missingId = () => new mongoose.Types.ObjectId().toString();
const emails = (res) => res.body.data.map((u) => u.email).sort();

describe('authentication on every user route', () => {
  it('rejects requests without a token (401)', async () => {
    const id = String(w.staffA1.user._id);
    for (const [method, path] of [
      ['get', '/users'],
      ['post', '/users'],
      ['post', `/users/${id}/deactivate`],
    ]) {
      expect((await api(method, path, null, {})).status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('GET /users', () => {
  it('an admin lists their whole agency (admins, owners, staff) and nothing from another agency', async () => {
    const res = await api('get', '/users', w.adminA);
    expect(res.status).toBe(200);
    expect(emails(res)).toEqual(
      [
        'admin.a@example.com',
        'owner.a1@example.com',
        'owner.a2@example.com',
        'staff.a1@example.com',
      ].sort(),
    );
    expect(res.body.meta).toMatchObject({ page: 1, limit: 20, total: 4 });
  });

  it('an owner lists only the users of their own business', async () => {
    expect(emails(await api('get', '/users', w.ownerA1))).toEqual(
      ['owner.a1@example.com', 'staff.a1@example.com'].sort(),
    );
    expect(emails(await api('get', '/users', w.ownerA2))).toEqual(['owner.a2@example.com']);
  });

  it('staff cannot list users (403)', async () => {
    const res = await api('get', '/users', w.staffA1);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('an admin can filter by business; a foreign business filter is a 404 identical to a nonexistent id', async () => {
    expect(emails(await api('get', `/users?businessId=${w.a1._id}`, w.adminA))).toEqual(
      ['owner.a1@example.com', 'staff.a1@example.com'].sort(),
    );
    const nonexistent = await api('get', `/users?businessId=${missingId()}`, w.adminA);
    expect(nonexistent.status).toBe(404);
    for (const res of [
      await api('get', `/users?businessId=${w.b1._id}`, w.adminA),
      await api('get', `/users?businessId=${w.a2._id}`, w.ownerA1),
      await api('get', `/users?businessId=${w.a1._id}`, w.adminB),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(nonexistent.body);
    }
  });

  it('never exposes password or session hashes, and is paginated', async () => {
    await User.updateOne({ _id: w.ownerA1.user._id }, { refreshTokenHash: 'HASH-SHOULD-NOT-LEAK' });
    const res = await api('get', '/users?limit=2', w.adminA);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/passwordHash|refreshTokenHash|HASH-SHOULD-NOT-LEAK|previousRefresh/);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toEqual({ page: 1, limit: 2, total: 4, totalPages: 2 });
    expect((await api('get', '/users?limit=2&page=9', w.adminA)).body.data).toEqual([]);
    expect(Object.keys(res.body.data[0]).sort()).toEqual(
      [
        'agencyId',
        'businessId',
        'createdAt',
        'email',
        'id',
        'isActive',
        'isDemoAccount',
        'mustChangePassword',
        'name',
        'role',
      ].sort(),
    );
  });

  it('rejects unknown and operator query keys (400)', async () => {
    expect((await api('get', '/users?role[$ne]=x', w.adminA)).status).toBe(400);
    expect((await api('get', `/users?agencyId=${w.agencyB._id}`, w.adminA)).status).toBe(400);
  });
});

describe('POST /users', () => {
  it('an owner creates staff in their OWN business, with a one-time temporary password', async () => {
    const res = await api('post', '/users', w.ownerA1, {
      name: 'New Staffer',
      email: 'New.Staffer@Example.com',
      role: 'business_staff',
    });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const { user, temporaryPassword } = res.body;
    expect(user).toMatchObject({
      name: 'New Staffer',
      email: 'new.staffer@example.com',
      role: 'business_staff',
      agencyId: String(w.agencyA._id),
      businessId: String(w.a1._id),
      isActive: true,
      mustChangePassword: true,
    });
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(12);
    expect(Object.keys(res.body).sort()).toEqual(['temporaryPassword', 'user']);
  });

  it('stores only a bcrypt hash; the password is in no later response', async () => {
    const created = await api('post', '/users', w.ownerA1, {
      name: 'New Staffer',
      email: 'new@example.com',
      role: 'business_staff',
    });
    const { temporaryPassword } = created.body;

    const stored = await User.findOne({ email: 'new@example.com' }).select('+passwordHash').lean();
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(await bcrypt.compare(temporaryPassword, stored.passwordHash)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(temporaryPassword); // no plaintext copy anywhere

    // The new user can log in with it (flag set), and it never shows up again.
    const login = await loginAs(app, 'new@example.com', temporaryPassword);
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    const later = [
      login.body,
      (await api('get', '/users', w.ownerA1)).body,
      (await api('get', '/users', w.adminA)).body,
      (await api('get', '/businesses', w.adminA)).body,
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${login.body.accessToken}`)
      ).body,
    ];
    expect(JSON.stringify(later)).not.toContain(temporaryPassword);
  });

  it('the new user is gated until they change the password, then works normally', async () => {
    const { body } = await api('post', '/users', w.ownerA1, {
      name: 'New Staffer',
      email: 'new@example.com',
      role: 'business_staff',
    });
    const login = await loginAs(app, 'new@example.com', body.temporaryPassword);
    const token = login.body.accessToken;
    const authed = { authHeader: `Bearer ${token}` };

    const blocked = await api('get', '/businesses', authed);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: body.temporaryPassword, newPassword: 'My0wnPassword' });
    expect(changed.status).toBe(200);

    const ok = await api('get', '/businesses', {
      authHeader: `Bearer ${changed.body.accessToken}`,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.map((b) => b.name)).toEqual(['A1 Business']); // sees only their business
  });

  it('every temporary password is different', async () => {
    const make = (i) =>
      api('post', '/users', w.ownerA1, {
        name: 'Staffer',
        email: `s${i}@example.com`,
        role: 'business_staff',
      });
    const results = await Promise.all([1, 2, 3, 4, 5].map(make));
    expect(new Set(results.map((r) => r.body.temporaryPassword)).size).toBe(5);
  });

  it('an owner cannot send businessId or agencyId, cannot create owners or admins (strict schema)', async () => {
    const base = { name: 'Sneaky', email: 'sneaky@example.com', role: 'business_staff' };
    for (const extra of [
      { businessId: String(w.a2._id) },
      { businessId: String(w.a1._id) }, // even their own: the scope decides, not the body
      { agencyId: String(w.agencyB._id) },
      { isActive: false },
      { mustChangePassword: false },
      { isDemoAccount: true },
      { role: 'business_owner' },
      { role: 'agency_admin' },
    ]) {
      const res = await api('post', '/users', w.ownerA1, { ...base, ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(await User.countDocuments({ email: 'sneaky@example.com' })).toBe(0);
  });

  it('an admin creates an owner or staff for a business of their own agency', async () => {
    const owner = await api('post', '/users', w.adminA, {
      name: 'Second Owner',
      email: 'second.owner@example.com',
      role: 'business_owner',
      businessId: String(w.a2._id),
    });
    expect(owner.status).toBe(201);
    expect(owner.body.user).toMatchObject({
      role: 'business_owner',
      businessId: String(w.a2._id),
      agencyId: String(w.agencyA._id),
    });
    const staff = await api('post', '/users', w.adminA, {
      name: 'Second Staff',
      email: 'second.staff@example.com',
      role: 'business_staff',
      businessId: String(w.a1._id),
    });
    expect(staff.status).toBe(201);
  });

  it('an admin naming a business outside their agency gets a 404 identical to a nonexistent id, and nothing is created', async () => {
    const body = (businessId) => ({
      name: 'Cross Tenant',
      email: 'cross@example.com',
      role: 'business_staff',
      businessId,
    });
    const nonexistent = await api('post', '/users', w.adminA, body(missingId()));
    const foreign = await api('post', '/users', w.adminA, body(String(w.b1._id)));
    expect(nonexistent.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(nonexistent.body);
    expect(await User.countDocuments({ email: 'cross@example.com' })).toBe(0);
  });

  it('an admin must name a business, and cannot send agencyId or create admins', async () => {
    const base = { name: 'Someone', email: 'someone@example.com', role: 'business_staff' };
    expect((await api('post', '/users', w.adminA, base)).status).toBe(400);
    const withBusiness = { ...base, businessId: String(w.a1._id) };
    expect(
      (await api('post', '/users', w.adminA, { ...withBusiness, agencyId: String(w.agencyB._id) }))
        .status,
    ).toBe(400);
    expect(
      (await api('post', '/users', w.adminA, { ...withBusiness, role: 'agency_admin' })).status,
    ).toBe(400);
    expect((await api('post', '/users', w.adminA, { ...withBusiness, role: 'owner' })).status).toBe(
      400,
    );
    expect(await User.countDocuments({ email: 'someone@example.com' })).toBe(0);
  });

  it('staff cannot create users (403)', async () => {
    const res = await api('post', '/users', w.staffA1, {
      name: 'Nope',
      email: 'nope@example.com',
      role: 'business_staff',
    });
    expect(res.status).toBe(403);
    expect(await User.countDocuments({ email: 'nope@example.com' })).toBe(0);
  });

  it('a taken email is a 409, including an email that belongs to another agency', async () => {
    const mine = await api('post', '/users', w.ownerA1, {
      name: 'Dup',
      email: 'STAFF.A1@example.com',
      role: 'business_staff',
    });
    expect(mine.status).toBe(409);
    const theirs = await api('post', '/users', w.ownerA1, {
      name: 'Dup',
      email: 'owner.b1@example.com',
      role: 'business_staff',
    });
    expect(theirs.status).toBe(409);
    expect(await User.countDocuments()).toBe(6); // unchanged
  });

  it('cannot create users in an archived business (409)', async () => {
    await Business.updateOne({ _id: w.a2._id }, { isArchived: true });
    const res = await api('post', '/users', w.adminA, {
      name: 'Late',
      email: 'late@example.com',
      role: 'business_staff',
      businessId: String(w.a2._id),
    });
    expect(res.status).toBe(409);
  });

  it('validates name and email', async () => {
    for (const extra of [{ name: 'x' }, { email: 'not-an-email' }, { email: { $ne: '' } }]) {
      const res = await api('post', '/users', w.ownerA1, {
        name: 'Valid Name',
        email: 'valid@example.com',
        role: 'business_staff',
        ...extra,
      });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
  });
});

describe('POST /users/:id/deactivate', () => {
  const deactivate = (actor, target) =>
    api('post', `/users/${target.user?._id ?? target}/deactivate`, actor, {});
  const reload = (target) => User.findById(target.user._id).select('+refreshTokenHash').lean();

  it('an owner deactivates staff: the token dies immediately, login fails, refresh is revoked', async () => {
    const login = await loginAs(app, 'staff.a1@example.com');
    const cookie = refreshCookie(login);
    const authed = { authHeader: `Bearer ${login.body.accessToken}` };
    expect((await api('get', '/businesses', authed)).status).toBe(200);

    const res = await deactivate(w.ownerA1, w.staffA1);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: String(w.staffA1.user._id), isActive: false });

    expect((await api('get', '/businesses', authed)).status).toBe(401); // same token, now dead
    expect((await loginAs(app, 'staff.a1@example.com')).status).toBe(401);
    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(refresh.status).toBe(401);
    expect((await reload(w.staffA1)).refreshTokenHash).toBeUndefined();
  });

  it('an admin can deactivate an owner or staff of any business in their agency', async () => {
    expect((await deactivate(w.adminA, w.ownerA2)).status).toBe(200);
    expect((await deactivate(w.adminA, w.staffA1)).status).toBe(200);
  });

  it('is idempotent', async () => {
    await deactivate(w.ownerA1, w.staffA1);
    expect((await deactivate(w.ownerA1, w.staffA1)).status).toBe(200);
  });

  it('a user cannot deactivate themselves (403)', async () => {
    for (const who of [w.ownerA1, w.adminA]) {
      const res = await deactivate(who, who);
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/your own account/);
      expect((await reload(who)).isActive).toBe(true);
    }
  });

  it('an owner cannot deactivate another owner, and nobody can deactivate an admin (403)', async () => {
    const coOwner = await createUserWithRole('business_owner', {
      agency: w.agencyA,
      business: w.a1,
      email: 'co.owner@example.com',
    });
    expect((await deactivate(w.ownerA1, coOwner)).status).toBe(403);
    const otherAdmin = await createUserWithRole('agency_admin', { agency: w.agencyA });
    expect((await deactivate(w.adminA, otherAdmin)).status).toBe(403);
    expect((await reload(coOwner)).isActive).toBe(true);
    expect((await reload(otherAdmin)).isActive).toBe(true);
  });

  it('staff cannot deactivate anyone: 403 for a colleague, 404 for a foreign user', async () => {
    const colleague = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
      email: 'colleague@example.com',
    });
    expect((await deactivate(w.staffA1, colleague)).status).toBe(403);
    expect((await deactivate(w.staffA1, w.ownerB1)).status).toBe(404);
    expect((await reload(colleague)).isActive).toBe(true);
  });

  it('cross-tenant deactivation is a 404 identical to a nonexistent id, and changes nothing', async () => {
    const nonexistent = await deactivate(w.adminA, missingId());
    expect(nonexistent.status).toBe(404);
    for (const res of [
      await deactivate(w.adminA, w.ownerB1), // other agency
      await deactivate(w.adminB, w.staffA1), // other agency, reversed
      await deactivate(w.ownerA1, w.ownerA2), // same agency, other business
      await deactivate(w.ownerA2, w.staffA1),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(nonexistent.body);
    }
    expect(await User.countDocuments({ isActive: false })).toBe(0);
  });

  it('demo accounts CAN be deactivated when DEMO_MODE is off (the default)', async () => {
    const demo = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
      email: 'demo.staff@example.com',
      fields: { isDemoAccount: true },
    });
    expect((await deactivate(w.ownerA1, demo)).status).toBe(200);
  });

  it('takes no body and a malformed id is a 400', async () => {
    const id = String(w.staffA1.user._id);
    expect(
      (await api('post', `/users/${id}/deactivate`, w.ownerA1, { isActive: true })).status,
    ).toBe(400);
    expect((await api('post', '/users/nope/deactivate', w.ownerA1, {})).status).toBe(400);
  });
});
