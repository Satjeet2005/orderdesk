import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { protect } from '../src/middleware/accountGate.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness, createUserWithRole } from './helpers/auth.js';

const app = express();
app.get('/private', ...protect(), (req, res) => res.json({ user: req.user }));
app.get('/pending-ok', ...protect({ allowPasswordChangePending: true }), (req, res) =>
  res.json({ user: req.user }),
);
app.use(errorHandler);

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const get = (path, header) => request(app).get(path).set('Authorization', header);

describe('accountGate: live account state on every request', () => {
  it('lets an active user through', async () => {
    const owner = await createUserWithRole('business_owner');
    expect((await get('/private', owner.authHeader)).status).toBe(200);
  });

  it('a user deactivated AFTER the token was issued is rejected immediately (401)', async () => {
    const owner = await createUserWithRole('business_owner');
    expect((await get('/private', owner.authHeader)).status).toBe(200);
    await User.updateOne({ _id: owner.user._id }, { isActive: false });
    const res = await get('/private', owner.authHeader);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    // ...also on the routes that stay open during a password change.
    expect((await get('/pending-ok', owner.authHeader)).status).toBe(401);
  });

  it('a deleted user is rejected (401)', async () => {
    const owner = await createUserWithRole('business_owner');
    await User.deleteOne({ _id: owner.user._id });
    expect((await get('/private', owner.authHeader)).status).toBe(401);
  });

  it('archived business rule: its users are blocked at the gate (401), admins are not affected', async () => {
    const agency = await createAgency();
    const business = await createBusiness(agency);
    const staff = await createUserWithRole('business_staff', { agency, business });
    const admin = await createUserWithRole('agency_admin', { agency });
    expect((await get('/private', staff.authHeader)).status).toBe(200);

    await Business.updateOne({ _id: business._id }, { isArchived: true });
    expect((await get('/private', staff.authHeader)).status).toBe(401);
    expect((await get('/private', admin.authHeader)).status).toBe(200);
  });

  it('a user whose business no longer exists is rejected (401)', async () => {
    const staff = await createUserWithRole('business_staff');
    await Business.deleteOne({ _id: staff.business._id });
    expect((await get('/private', staff.authHeader)).status).toBe(401);
  });

  it('mustChangePassword blocks normal routes with 403 PASSWORD_CHANGE_REQUIRED but not the allowed ones', async () => {
    const staff = await createUserWithRole('business_staff', {
      fields: { mustChangePassword: true },
    });
    const blocked = await get('/private', staff.authHeader);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await get('/pending-ok', staff.authHeader)).status).toBe(200);
  });

  it('role and tenant ids come from the database, not the token', async () => {
    const owner = await createUserWithRole('business_owner');
    const otherBusiness = await createBusiness(owner.agency);
    await User.updateOne(
      { _id: owner.user._id },
      { role: 'business_staff', businessId: otherBusiness._id },
    );
    const res = await get('/private', owner.authHeader); // token still says owner of the old business
    expect(res.body.user).toEqual({
      id: String(owner.user._id),
      role: 'business_staff',
      agencyId: String(owner.agency._id),
      businessId: String(otherBusiness._id),
    });
  });

  it('a bad token never reaches the database lookup (401 from authenticate)', async () => {
    expect((await get('/private', 'Bearer nope')).status).toBe(401);
  });
});
