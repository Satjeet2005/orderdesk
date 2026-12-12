import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// Runs before the imports below, so config/env.js sees DEMO_MODE=true for this whole file.
vi.hoisted(() => {
  process.env.DEMO_MODE = 'true';
});

import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { User } from '../src/models/User.js';
import {
  createAgency,
  createBusiness,
  createUserWithRole,
  registerAgency,
} from './helpers/auth.js';

const app = createApp();

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const change = (token) =>
  request(app)
    .post('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${token}`)
    .send({ currentPassword: 'Passw0rd123', newPassword: 'N3wPassword!' });

describe('DEMO_MODE=true', () => {
  it('is on for this file', () => {
    expect(env.DEMO_MODE).toBe(true);
  });

  it('change-password returns 403 for a demo account', async () => {
    const { token } = await createUserWithRole('business_owner', {
      fields: { isDemoAccount: true },
    });
    const res = await change(token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('a normal (non-demo) account can still change its password', async () => {
    const { token } = await createUserWithRole('business_owner');
    expect((await change(token)).status).toBe(200);
  });

  it('self-signup creates a SANDBOX agency', async () => {
    const res = await registerAgency(app);
    expect(res.status).toBe(201);
    expect((await Agency.findById(res.body.user.agencyId)).isSandbox).toBe(true);
  });

  it('demo accounts cannot be deactivated, but ordinary users can', async () => {
    const owner = await createUserWithRole('business_owner');
    const common = { agency: owner.agency, business: owner.business };
    const demo = await createUserWithRole('business_staff', {
      ...common,
      fields: { isDemoAccount: true },
    });
    const normal = await createUserWithRole('business_staff', common);
    const deactivate = (target) =>
      request(app)
        .post(`/api/v1/users/${target.user._id}/deactivate`)
        .set('Authorization', owner.authHeader)
        .send({});

    const blocked = await deactivate(demo);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/Demo accounts/);
    expect((await User.findById(demo.user._id)).isActive).toBe(true);
    expect((await deactivate(normal)).status).toBe(200);
  });
});

describe('DEMO_MODE=true: public form', () => {
  it('a valid form says demo: true; unknown, disabled and archived forms stay identical 404s', async () => {
    const agency = await createAgency();
    const biz = await createBusiness(agency, { name: 'Demo Biz', vertical: 'real_estate' });
    const ok = await request(app).get(`/api/v1/public/forms/${biz.form.publicKey}`);
    expect(ok.status).toBe(200);
    expect(ok.body.demo).toBe(true);
    expect(Object.keys(ok.body).sort()).toEqual(['business', 'demo', 'form', 'renderToken']);

    const unknown = await request(app).get('/api/v1/public/forms/no-such-key-at-all');
    await Business.updateOne({ _id: biz._id }, { 'form.isEnabled': false });
    const disabled = await request(app).get(`/api/v1/public/forms/${biz.form.publicKey}`);
    await Business.updateOne({ _id: biz._id }, { 'form.isEnabled': true, isArchived: true });
    const archived = await request(app).get(`/api/v1/public/forms/${biz.form.publicKey}`);
    for (const res of [unknown, disabled, archived]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(unknown.body);
      expect(res.body.demo).toBeUndefined();
    }
  });
});
