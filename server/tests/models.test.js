import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness } from './helpers/auth.js';

beforeAll(async () => {
  await startDb();
  await Promise.all([User.init(), Agency.init(), Business.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

const userFields = (agency, overrides = {}) => ({
  name: 'Some User',
  email: `u${Math.random().toString(36).slice(2)}@example.com`,
  passwordHash: 'x',
  agencyId: agency._id,
  ...overrides,
});

describe('User: role and business must agree (schema level)', () => {
  it('agency_admin with no business is valid', async () => {
    const agency = await createAgency();
    const user = await User.create(userFields(agency, { role: 'agency_admin' }));
    expect(user.businessId).toBeNull();
    expect(user).toMatchObject({ isActive: true, mustChangePassword: false, isDemoAccount: false });
  });

  it('agency_admin with a businessId is rejected', async () => {
    const agency = await createAgency();
    const business = await createBusiness(agency);
    await expect(
      User.create(userFields(agency, { role: 'agency_admin', businessId: business._id })),
    ).rejects.toThrow(/agency_admin must not belong to a business/);
  });

  it.each(['business_owner', 'business_staff'])(
    '%s without a businessId is rejected',
    async (role) => {
      const agency = await createAgency();
      await expect(User.create(userFields(agency, { role }))).rejects.toThrow(
        /must belong to a business/,
      );
      await expect(User.create(userFields(agency, { role, businessId: null }))).rejects.toThrow(
        /must belong to a business/,
      );
    },
  );

  it.each(['business_owner', 'business_staff'])('%s with a businessId is valid', async (role) => {
    const agency = await createAgency();
    const business = await createBusiness(agency);
    const user = await User.create(userFields(agency, { role, businessId: business._id }));
    expect(String(user.businessId)).toBe(String(business._id));
  });

  it('a role is required and must be one of the three (no default, no legacy names)', async () => {
    const agency = await createAgency();
    await expect(User.create(userFields(agency))).rejects.toThrow(/role/);
    for (const role of ['customer', 'staff', 'owner', 'admin']) {
      await expect(User.create(userFields(agency, { role }))).rejects.toThrow(/role/);
    }
  });

  it('agencyId is required', async () => {
    await expect(
      User.create({
        name: 'No Agency',
        email: 'na@example.com',
        passwordHash: 'x',
        role: 'agency_admin',
      }),
    ).rejects.toThrow(/agencyId/);
  });

  it('email is globally unique, across agencies and case-insensitively', async () => {
    const a = await createAgency();
    const b = await createAgency();
    await User.create(userFields(a, { role: 'agency_admin', email: 'same@example.com' }));
    await expect(
      User.create(userFields(b, { role: 'agency_admin', email: 'SAME@example.com' })),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('never selects secrets by default', async () => {
    const agency = await createAgency();
    await User.create(
      userFields(agency, { role: 'agency_admin', refreshTokenHash: 'abc', passwordHash: 'secret' }),
    );
    const found = await User.findOne().lean();
    expect(found).not.toHaveProperty('passwordHash');
    expect(found).not.toHaveProperty('refreshTokenHash');
  });
});

describe('Business', () => {
  it('generates a form key and verify token of at least 24 random bytes, base64url, all different', async () => {
    const agency = await createAgency();
    const businesses = await Promise.all(Array.from({ length: 5 }, () => createBusiness(agency)));
    const keys = businesses.map((b) => b.form.publicKey);
    const tokens = businesses.map((b) => b.meta.verifyToken);
    expect(new Set(keys).size).toBe(5);
    expect(new Set([...keys, ...tokens]).size).toBe(10);
    for (const value of [...keys, ...tokens]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(Buffer.from(value, 'base64url').length).toBeGreaterThanOrEqual(24);
    }
  });

  it('enforces the unique form key index', async () => {
    const agency = await createAgency();
    const first = await createBusiness(agency);
    await expect(
      Business.create({
        agencyId: agency._id,
        name: 'Dup Key',
        form: { publicKey: first.form.publicKey },
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('limits: knowledge 4,000 chars, 20 service areas, name 2-80, E.164 display number', async () => {
    const agency = await createAgency();
    const make = (o) => Business.create({ agencyId: agency._id, name: 'Valid Name', ...o });
    await expect(make({ knowledge: 'x'.repeat(4000) })).resolves.toBeTruthy();
    await expect(make({ knowledge: 'x'.repeat(4001) })).rejects.toThrow(/knowledge/);
    await expect(
      make({ serviceAreas: Array.from({ length: 21 }, (_, i) => `Area ${i}`) }),
    ).rejects.toThrow();
    await expect(make({ name: 'x' })).rejects.toThrow(/name/);
    await expect(make({ name: 'x'.repeat(81) })).rejects.toThrow(/name/);
    await expect(make({ whatsappDisplayNumber: '98765 43210' })).rejects.toThrow();
    await expect(make({ whatsappDisplayNumber: '+919876543210' })).resolves.toBeTruthy();
    await expect(make({ vertical: 'restaurant' })).rejects.toThrow(/vertical/);
  });

  it('the encrypted webhook secret is never selected unless asked for explicitly', async () => {
    const agency = await createAgency();
    const business = await createBusiness(agency, {
      meta: { secretEnc: { ciphertext: 'c', iv: 'i', tag: 't' } },
    });
    const found = await Business.findById(business._id).lean();
    expect(found.meta).not.toHaveProperty('secretEnc');
    const withSecret = await Business.findById(business._id).select('+meta.secretEnc').lean();
    expect(withSecret.meta.secretEnc).toMatchObject({ ciphertext: 'c' });
  });
});

describe('Agency', () => {
  it('slug is unique and required', async () => {
    await Agency.create({ name: 'One Agency', slug: 'one' });
    await expect(Agency.create({ name: 'Two Agency', slug: 'one' })).rejects.toMatchObject({
      code: 11000,
    });
    await expect(Agency.create({ name: 'No Slug' })).rejects.toThrow(/slug/);
    expect(mongoose.connection.collections.agencies).toBeTruthy();
  });
});
