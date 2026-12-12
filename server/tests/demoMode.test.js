import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// Runs before the imports below, so config/env.js sees DEMO_MODE=true for this whole file.
vi.hoisted(() => {
  process.env.DEMO_MODE = 'true';
});

import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { Agency } from '../src/models/Agency.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { User } from '../src/models/User.js';
import { createUserWithRole, registerAgency } from './helpers/auth.js';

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
