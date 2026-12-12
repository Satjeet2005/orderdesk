import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { registerAgency } from './helpers/auth.js';

// Sprint 0 acceptance flow, through HTTP only (no direct database setup of users or businesses):
// signup -> admin creates a business and an owner -> owner logs in with the temporary password ->
// is forced to change it -> then sees only their own business.
const app = createApp();

beforeAll(async () => {
  await startDb();
  await User.init();
});
afterAll(stopDb);
beforeEach(clearDb);

const call = (method, path, token, body) => {
  const req = request(app)[method](`/api/v1${path}`);
  if (token) req.set('Authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
};

describe('Sprint 0 end-to-end flow', () => {
  it('signup, create business and owner, forced password change, then own business only', async () => {
    // Two agencies sign up independently.
    const a = await registerAgency(app, { email: 'admin.a@example.com', agencyName: 'Agency A' });
    const b = await registerAgency(app, { email: 'admin.b@example.com', agencyName: 'Agency B' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.user).toMatchObject({ role: 'agency_admin', businessId: null });
    expect(a.body.user.agencyId).not.toBe(b.body.user.agencyId);

    // Agency A's admin creates two businesses and an owner for the first.
    const adminToken = a.body.accessToken;
    const first = (await call('post', '/businesses', adminToken, { name: 'First Clinic' })).body
      .business;
    const second = (await call('post', '/businesses', adminToken, { name: 'Second Studio' })).body
      .business;
    const created = await call('post', '/users', adminToken, {
      name: 'Olivia Owner',
      email: 'olivia@example.com',
      role: 'business_owner',
      businessId: first.id,
    });
    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({ mustChangePassword: true, businessId: first.id });
    const { temporaryPassword } = created.body;

    // The owner logs in with the temporary password and is flagged.
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'olivia@example.com', password: temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    const tempToken = login.body.accessToken;

    // Until they change it, every business route is refused.
    const blocked = await call('get', '/businesses', tempToken);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    // They change it (the temporary password stops working).
    const changed = await call('post', '/auth/change-password', tempToken, {
      currentPassword: temporaryPassword,
      newPassword: 'N3wPassword!',
    });
    expect(changed.status).toBe(200);
    expect(changed.body.user.mustChangePassword).toBe(false);
    const ownerToken = changed.body.accessToken;
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'olivia@example.com', password: temporaryPassword });
    expect(oldLogin.status).toBe(401);

    // Now they see only their own business: not the sibling business, not another agency's.
    const list = await call('get', '/businesses', ownerToken);
    expect(list.status).toBe(200);
    expect(list.body.data.map((x) => x.id)).toEqual([first.id]);
    expect((await call('get', `/businesses/${first.id}`, ownerToken)).status).toBe(200);
    const sibling = await call('get', `/businesses/${second.id}`, ownerToken);
    const missing = await call('get', '/businesses/64b000000000000000000000', ownerToken);
    expect(sibling.status).toBe(404);
    expect(sibling.body).toEqual(missing.body);

    // Agency B's admin sees nothing of agency A.
    const other = await call('get', '/businesses', b.body.accessToken);
    expect(other.body.data).toEqual([]);
    expect((await call('get', `/businesses/${first.id}`, b.body.accessToken)).status).toBe(404);
  });
});
