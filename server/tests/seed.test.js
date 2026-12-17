import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { Lead } from '../src/models/Lead.js';
import { LeadTombstone } from '../src/models/LeadTombstone.js';
import { readFileSync } from 'node:fs';
import { runSeed, parseSeedArgs, maskHost, SeedError, DEFAULT_LEADS } from '../scripts/seed.js';
import { createRng } from '../scripts/seedRng.js';
import { DEMO_PASSWORD } from '../scripts/seedData.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

// Deliberately NOT "now": if Mongoose overwrote createdAt/updatedAt, the tests would notice.
const ANCHOR = new Date('2026-06-15T10:30:00.000Z');
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const app = createApp();

// bcrypt cost 4 keeps the suite fast; production seeding uses the default cost 10.
const seed = (options = {}) => runSeed({ now: ANCHOR, leads: 0, bcryptCost: 4, ...options });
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

describe('seed: through the real API, each demo login sees exactly its own scope', () => {
  beforeEach(() => seed());

  const loginAndList = async (email, path) => {
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: DEMO_PASSWORD });
    return request(app).get(path).set('Authorization', `Bearer ${login.body.accessToken}`);
  };

  it('the agency admin sees all three businesses and all five users', async () => {
    const businesses = await loginAndList('admin@jawab.demo', '/api/v1/businesses');
    expect(businesses.body.data.map((b) => b.name).sort()).toEqual([
      'Brightsmile Dental',
      'Northstar Realty',
      'Summit Coaching',
    ]);
    const users = await loginAndList('admin@jawab.demo', '/api/v1/users');
    expect(users.body.meta.total).toBe(5);
  });

  it('each owner and the staff user see only their own business', async () => {
    const expected = {
      'owner@jawab.demo': 'Northstar Realty',
      'staff@jawab.demo': 'Northstar Realty',
      'owner.brightsmile@jawab.demo': 'Brightsmile Dental',
      'owner.summit@jawab.demo': 'Summit Coaching',
    };
    for (const [email, name] of Object.entries(expected)) {
      const res = await loginAndList(email, '/api/v1/businesses');
      expect(
        res.body.data.map((b) => b.name),
        email,
      ).toEqual([name]);
    }
  });

  it('owners list only their own business users; staff cannot list users', async () => {
    const owner = await loginAndList('owner@jawab.demo', '/api/v1/users');
    expect(owner.body.data.map((u) => u.email).sort()).toEqual([
      'owner@jawab.demo',
      'staff@jawab.demo',
    ]);
    expect((await loginAndList('staff@jawab.demo', '/api/v1/users')).status).toBe(403);
  });

  it('seeded staff do not get the webhook verify token; owners do', async () => {
    const northstar = (await Business.findOne({ name: 'Northstar Realty' }).lean())._id;
    const staff = await loginAndList('staff@jawab.demo', `/api/v1/businesses/${northstar}`);
    expect(staff.body.business).not.toHaveProperty('meta');
    const owner = await loginAndList('owner@jawab.demo', `/api/v1/businesses/${northstar}`);
    expect(owner.body.business.meta.verifyToken).toBeTruthy();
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
    await seed({ reset: true, yes: true, now: new Date(ANCHOR.getTime() + DAY) });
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

  it('rejects invalid --leads and --now values', async () => {
    for (const leads of [-1, 1.5, Number.NaN, 10_001]) {
      await expect(seed({ leads })).rejects.toThrow(/--leads/);
    }
    await expect(seed({ now: new Date('not a date') })).rejects.toThrow(/--now/);
    expect(await User.countDocuments()).toBe(0);
  });

  it('parseSeedArgs reads flags, applies defaults and rejects unknown flags', () => {
    expect(parseSeedArgs([])).toMatchObject({
      reset: false,
      yes: false,
      leads: DEFAULT_LEADS,
      allowProduction: false,
    });
    expect(parseSeedArgs(['--leads', '0']).leads).toBe(0);
    expect(
      parseSeedArgs([
        '--reset',
        '--yes',
        '--leads',
        '50',
        '--now',
        '2026-06-15T10:30:00Z',
        '--allow-production',
      ]),
    ).toMatchObject({ reset: true, yes: true, leads: 50, allowProduction: true, now: ANCHOR });
    expect(parseSeedArgs(['--anchor', '2026-06-15T10:30:00Z']).now).toEqual(ANCHOR); // older name
    expect(() => parseSeedArgs(['--wipe'])).toThrow(SeedError);
    expect(Number.isNaN(parseSeedArgs(['--leads', 'abc']).leads)).toBe(true);
  });

  it('seeds the requested number of leads, in batches, and reports how long it took', async () => {
    const result = await seed({ leads: 700 });
    expect(result).toMatchObject({
      status: 'seeded',
      agencies: 1,
      businesses: 3,
      users: 5,
      leads: 700,
    });
    expect(typeof result.seconds).toBe('number');
    expect(await Lead.countDocuments()).toBe(700);
  });

  it('docs/embed-test.html uses the seeded Northstar form key (and the key does not depend on now)', async () => {
    await seed();
    const key = (await Business.findOne({ name: 'Northstar Realty' }).lean()).form.publicKey;
    const html = readFileSync(new URL('../../docs/embed-test.html', import.meta.url), 'utf8');
    expect(html.match(/data-form="([^"]+)"/g)).toEqual([
      `data-form="${key}"`,
      `data-form="${key}"`,
    ]);
    await seed({ reset: true, yes: true, now: new Date(ANCHOR.getTime() + 40 * DAY) });
    expect((await Business.findOne({ name: 'Northstar Realty' }).lean()).form.publicKey).toBe(key);
  });

  it('--leads 0 seeds tenants only', async () => {
    expect(await seed()).toMatchObject({ users: 5, leads: 0 });
    expect(await Lead.countDocuments()).toBe(0);
  });

  it('reset clears leads and tombstones too; existing leads block a plain re-run', async () => {
    await seed({ leads: 50 });
    await LeadTombstone.create({
      agencyId: new mongoose.Types.ObjectId(),
      businessId: new mongoose.Types.ObjectId(),
      source: 'manual',
      createdAtOriginal: new Date(),
      deletedAt: new Date(),
      deletedBy: new mongoose.Types.ObjectId(),
      reason: 'erasure',
    });
    expect(await seed({ leads: 50 })).toMatchObject({ status: 'skipped' });
    await seed({ leads: 60, reset: true, yes: true });
    expect(await Lead.countDocuments()).toBe(60);
    expect(await LeadTombstone.countDocuments()).toBe(0);
  });

  it('a failure part-way leaves NOTHING behind, so the next run is not blocked', async () => {
    const spy = vi.spyOn(Business, 'insertMany').mockRejectedValueOnce(new Error('db went away'));
    await expect(seed()).rejects.toThrow('db went away');
    spy.mockRestore();
    expect(await Agency.countDocuments()).toBe(0);
    expect(await Business.countDocuments()).toBe(0);
    expect(await User.countDocuments()).toBe(0);
    expect((await seed()).status).toBe('seeded'); // and a retry works
  });

  it('a failure after the businesses were inserted also cleans up businesses and agency', async () => {
    const spy = vi.spyOn(User, 'insertMany').mockRejectedValueOnce(new Error('db went away'));
    await expect(seed()).rejects.toThrow('db went away');
    spy.mockRestore();
    expect(await Agency.countDocuments()).toBe(0);
    expect(await Business.countDocuments()).toBe(0);
  });

  it('seed code never uses Math.random or crypto (determinism); secrets come from the seeded PRNG only', () => {
    for (const file of ['seed.js', 'seedData.js', 'seedRng.js']) {
      const text = readFileSync(new URL(`../scripts/${file}`, import.meta.url), 'utf8');
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // comments may mention them
      expect(code, file).not.toMatch(/Math\.random|node:crypto|from 'crypto'/);
    }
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

describe('seed: the demo never triggers the model', () => {
  it('produces zero pending-AI leads and zero jobs, and the demo agency is flagged isDemo', async () => {
    const { Job } = await import('../src/models/Job.js');
    await seed({ leads: 200 });
    expect(await Lead.countDocuments()).toBe(200);
    expect(await Lead.countDocuments({ 'ai.status': 'pending' })).toBe(0);
    expect(await Job.countDocuments()).toBe(0);
    expect(await Agency.countDocuments({ isDemo: true })).toBe(1);
  });
});
