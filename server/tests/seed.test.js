import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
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

describe('seed: users', () => {
  beforeEach(() => seed());

  it('creates the 3 demo accounts with the documented roles', async () => {
    expect(await User.countDocuments()).toBe(3);
    const demo = await User.find({ email: /@orderdesk\.demo$/ }).lean();
    expect(Object.fromEntries(demo.map((u) => [u.email, u.role]))).toEqual({
      'owner@orderdesk.demo': 'owner',
      'staff@orderdesk.demo': 'staff',
      'customer@orderdesk.demo': 'customer',
    });
  });

  it('hashes the demo password with bcrypt and the demo logins work through the real API', async () => {
    const stored = await User.findOne({ email: 'owner@orderdesk.demo' }).select('+passwordHash');
    expect(stored.passwordHash).not.toContain(DEMO_PASSWORD);
    expect(await bcrypt.compare(DEMO_PASSWORD, stored.passwordHash)).toBe(true);

    for (const email of [
      'owner@orderdesk.demo',
      'staff@orderdesk.demo',
      'customer@orderdesk.demo',
    ]) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: DEMO_PASSWORD });
      expect(res.status, email).toBe(200);
    }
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

  it('skips when the users collection already has data', async () => {
    await User.create({ name: 'Stray User', email: 'stray@example.com', passwordHash: 'x' });
    expect((await seed()).status).toBe('skipped');
    expect(await User.countDocuments()).toBe(1);
  });

  it('--reset requires --yes: without it nothing is touched', async () => {
    await seed();
    const before = await snapshot();
    await expect(seed({ reset: true })).rejects.toThrow(/--yes/);
    expect(await snapshot()).toBe(before);
  });

  it('--reset clears ONLY the seeded collections and reports a masked target', async () => {
    await seed();
    await User.create({ name: 'Stray User', email: 'stray@example.com', passwordHash: 'x' });
    const other = mongoose.connection.collection('knowledgedocs');
    await other.insertOne({ title: 'keep me' });

    const result = await seed({ reset: true, yes: true });
    expect(result.status).toBe('seeded');
    expect(await User.findOne({ email: 'stray@example.com' })).toBeNull();
    expect(await User.countDocuments()).toBe(3);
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
    expect(await User.countDocuments()).toBe(3);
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
