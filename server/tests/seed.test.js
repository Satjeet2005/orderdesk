import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { runSeed, parseSeedArgs, maskHost, SeedError } from '../scripts/seed.js';
import { createRng } from '../scripts/seedRng.js';
import { DEMO_PASSWORD } from '../scripts/seedData.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

// Deliberately NOT "now": if Mongoose overwrote createdAt/updatedAt, the tests would notice.
const ANCHOR = new Date('2026-06-15T10:30:00.000Z');
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const app = createApp();

// bcrypt cost 4 keeps the suite fast; production seeding uses the default cost 10.
const seed = (options = {}) => runSeed({ anchor: ANCHOR, bcryptCost: 4, ...options });
const snapshot = async () => JSON.stringify({ users: await User.find().sort({ email: 1 }).lean() });

beforeAll(async () => {
  await startDb();
});
afterAll(stopDb);
beforeEach(clearDb);

const EMAILS = [
  'admin@jawab.demo',
  'owner@jawab.demo',
  'staff@jawab.demo',
  'owner.brightsmile@jawab.demo',
  'owner.summit@jawab.demo',
];

describe('seed: demo agency, businesses and users', () => {
  beforeEach(() => seed());

  it('creates one agency with three businesses of the documented verticals', async () => {
    const agency = await Agency.findOne().lean();
    expect(agency).toMatchObject({ name: 'Demo Growth Agency', isSandbox: false });
    const businesses = await Business.find().lean();
    expect(Object.fromEntries(businesses.map((b) => [b.name, [b.vertical, b.city]]))).toEqual({
      'Northstar Realty': ['real_estate', 'Mohali'],
      'Brightsmile Dental': ['clinic', 'Chandigarh'],
      'Summit Coaching': ['coaching', 'Panchkula'],
    });
    for (const b of businesses) {
      expect(String(b.agencyId)).toBe(String(agency._id));
      expect(b.isArchived).toBe(false);
      expect(b.knowledge.length).toBeLessThanOrEqual(4000);
    }
  });

  it('creates the five demo users with the documented roles and businesses', async () => {
    expect(await User.countDocuments()).toBe(5);
    const northstar = await Business.findOne({ name: 'Northstar Realty' }).lean();
    const users = await User.find().lean();
    const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));
    expect(Object.keys(byEmail).sort()).toEqual([...EMAILS].sort());

    expect(byEmail['admin@jawab.demo']).toMatchObject({ role: 'agency_admin', businessId: null });
    for (const email of ['owner@jawab.demo', 'staff@jawab.demo']) {
      expect(String(byEmail[email].businessId)).toBe(String(northstar._id));
    }
    expect(byEmail['owner@jawab.demo'].role).toBe('business_owner');
    expect(byEmail['staff@jawab.demo'].role).toBe('business_staff');
    expect(byEmail['owner.brightsmile@jawab.demo'].role).toBe('business_owner');
    expect(byEmail['owner.summit@jawab.demo'].role).toBe('business_owner');

    const agency = await Agency.findOne().lean();
    for (const u of users) {
      expect(String(u.agencyId)).toBe(String(agency._id));
      expect(u).toMatchObject({ isDemoAccount: true, isActive: true, mustChangePassword: false });
    }
    expect(String(agency.createdBy)).toBe(String(byEmail['admin@jawab.demo']._id));
  });

  it('hashes the demo password with bcrypt and every demo login works through the real API', async () => {
    const stored = await User.findOne({ email: 'owner@jawab.demo' }).select('+passwordHash');
    expect(stored.passwordHash).not.toContain(DEMO_PASSWORD);
    expect(await bcrypt.compare(DEMO_PASSWORD, stored.passwordHash)).toBe(true);

    for (const email of EMAILS) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: DEMO_PASSWORD });
      expect(res.status, email).toBe(200);
      expect(res.body.user.email).toBe(email);
    }
  });

  it('every business has its own unguessable-length form key and verify token', async () => {
    const businesses = await Business.find().lean();
    const values = businesses.flatMap((b) => [b.form.publicKey, b.meta.verifyToken]);
    expect(new Set(values).size).toBe(6);
    for (const v of values) expect(Buffer.from(v, 'base64url').length).toBeGreaterThanOrEqual(24);
  });
});

describe('seed: determinism, idempotency and reset', () => {
  it('the same anchor produces identical documents, including ids and timestamps', async () => {
    await seed();
    const first = await snapshot();
    await seed({ reset: true, yes: true });
    expect(await snapshot()).toBe(first);
  });

  it('a different anchor produces different timestamps', async () => {
    await seed();
    const first = await snapshot();
    await seed({ reset: true, yes: true, anchor: new Date(ANCHOR.getTime() + DAY) });
    expect(await snapshot()).not.toBe(first);
  });

  it('re-running without --reset changes nothing and reports skipped', async () => {
    await seed();
    const before = await snapshot();
    const again = await seed();
    expect(again.status).toBe('skipped');
    expect(await snapshot()).toBe(before);
  });

  it('skips when ANY seeded collection already has data', async () => {
    await Agency.create({ name: 'Lonely Agency', slug: 'lonely' });
    expect((await seed()).status).toBe('skipped');
    expect(await User.countDocuments()).toBe(0);
    expect(await Business.countDocuments()).toBe(0);
  });

  it('--reset requires --yes: without it nothing is touched', async () => {
    await seed();
    const before = await snapshot();
    await expect(seed({ reset: true })).rejects.toThrow(/--yes/);
    expect(await snapshot()).toBe(before);
  });

  it('--reset clears ONLY the seeded collections and reports a masked target', async () => {
    await seed();
    const stray = await Agency.create({ name: 'Stray Agency', slug: 'stray' });
    await Business.create({ agencyId: stray._id, name: 'Stray Business' });
    const other = mongoose.connection.collection('knowledgedocs');
    await other.insertOne({ title: 'keep me' });

    const result = await seed({ reset: true, yes: true });
    expect(result.status).toBe('seeded');
    expect(await Agency.findOne({ slug: 'stray' })).toBeNull();
    expect(await Business.findOne({ name: 'Stray Business' })).toBeNull();
    expect(await User.countDocuments()).toBe(5);
    expect(await Business.countDocuments()).toBe(3);
    expect(await other.countDocuments()).toBe(1);

    expect(result.target).toContain(mongoose.connection.name);
    expect(result.target).not.toContain(mongoose.connection.host);
  });
});

describe('seed: guards and arguments', () => {
  it('refuses in production without --allow-production, and writes nothing', async () => {
    await expect(seed({ isProduction: true })).rejects.toThrow(/production/);
    expect(await User.countDocuments()).toBe(0);
    expect((await seed({ isProduction: true, allowProduction: true })).status).toBe('seeded');
  });

  it('the production guard also blocks --reset', async () => {
    await seed();
    await expect(seed({ isProduction: true, reset: true, yes: true })).rejects.toBeInstanceOf(
      SeedError,
    );
    expect(await User.countDocuments()).toBe(5);
  });

  it('rejects invalid --leads and --anchor values', async () => {
    for (const leads of [-1, 1.5, Number.NaN, 10_001]) {
      await expect(seed({ leads })).rejects.toThrow(/--leads/);
    }
    await expect(seed({ anchor: new Date('not a date') })).rejects.toThrow(/--anchor/);
    expect(await User.countDocuments()).toBe(0);
  });

  it('parseSeedArgs reads flags, applies defaults and rejects unknown flags', () => {
    expect(parseSeedArgs([])).toMatchObject({
      reset: false,
      yes: false,
      leads: 0,
      allowProduction: false,
    });
    expect(
      parseSeedArgs([
        '--reset',
        '--yes',
        '--leads',
        '50',
        '--anchor',
        '2026-06-15T10:30:00Z',
        '--allow-production',
      ]),
    ).toMatchObject({ reset: true, yes: true, leads: 50, allowProduction: true, anchor: ANCHOR });
    expect(() => parseSeedArgs(['--wipe'])).toThrow(SeedError);
    expect(Number.isNaN(parseSeedArgs(['--leads', 'abc']).leads)).toBe(true);
  });

  it('maskHost hides most of the hostname', () => {
    expect(maskHost('cluster0.ab12cd.mongodb.net')).toBe('cl***.net');
    expect(maskHost('')).toBe('***');
  });
});

describe('seeded PRNG', () => {
  it('same seed gives the same sequence; different seeds differ; values stay in range', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 20 }, () => a.next());
    expect(Array.from({ length: 20 }, () => b.next())).toEqual(seqA);
    expect(Array.from({ length: 20 }, () => createRng(43).next())).not.toEqual(seqA);
    for (const v of seqA) expect(v >= 0 && v < 1).toBe(true);
    const r = createRng(1);
    for (let i = 0; i < 500; i++) {
      const n = r.int(3, 7);
      expect(n >= 3 && n <= 7 && Number.isInteger(n)).toBe(true);
    }
  });
});
