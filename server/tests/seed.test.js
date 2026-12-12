import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Order } from '../src/models/Order.js';
import { TRANSITIONS } from '../src/services/orderService.js';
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
const snapshot = async () =>
  JSON.stringify({
    users: await User.find().sort({ email: 1 }).lean(),
    menu: await MenuItem.find().sort({ name: 1 }).lean(),
    orders: await Order.find().sort({ idempotencyKey: 1 }).lean(),
  });

beforeAll(async () => {
  await startDb();
});
afterAll(stopDb);
beforeEach(clearDb);

describe('seed: users and menu', () => {
  beforeEach(() => seed());

  it('creates 3 demo accounts plus 8 customers with the documented roles', async () => {
    expect(await User.countDocuments()).toBe(11);
    expect(await User.countDocuments({ role: 'customer' })).toBe(9);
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

  it('creates 25 menu items across the 5 categories with exactly 2 unavailable', async () => {
    const items = await MenuItem.find().lean();
    expect(items).toHaveLength(25);
    expect(items.filter((i) => !i.isAvailable)).toHaveLength(2);
    const byCategory = Object.groupBy(items, (i) => i.category);
    expect(Object.keys(byCategory).sort()).toEqual([
      'Desserts',
      'Drinks',
      'Mains',
      'Starters',
      'Wraps',
    ]);
  });

  it('every item has an explicit veg flag, a valid integer paise price and a unique name', async () => {
    const items = await MenuItem.find().lean();
    for (const item of items) {
      expect(typeof item.isVeg, item.name).toBe('boolean');
      expect(Number.isInteger(item.price) && item.price >= 1, item.name).toBe(true);
    }
    expect(new Set(items.map((i) => i.name)).size).toBe(items.length);
    expect(items.some((i) => i.isVeg)).toBe(true);
    expect(items.some((i) => !i.isVeg)).toBe(true);
  });

  it('includes the veg Paneer Tikka Wrap and the non-veg Chicken Tikka Wrap, both available', async () => {
    const paneer = await MenuItem.findOne({ name: 'Paneer Tikka Wrap' }).lean();
    const chicken = await MenuItem.findOne({ name: 'Chicken Tikka Wrap' }).lean();
    expect(paneer).toMatchObject({ isVeg: true, isAvailable: true, category: 'Wraps' });
    expect(chicken).toMatchObject({ isVeg: false, isAvailable: true, category: 'Wraps' });
  });

  it('the seeded menu is served by the public API (unavailable items hidden)', async () => {
    const res = await request(app).get('/api/v1/menu?limit=100');
    expect(res.body.meta.total).toBe(23);
  });
});

describe('seed: orders', () => {
  it('defaults to 300 orders and honours --orders', async () => {
    const result = await seed();
    expect(result).toMatchObject({ status: 'seeded', users: 11, menuItems: 25, orders: 300 });
    expect(await Order.countDocuments()).toBe(300);

    await seed({ reset: true, yes: true, orders: 40 });
    expect(await Order.countDocuments()).toBe(40);

    await seed({ reset: true, yes: true, orders: 0 });
    expect(await Order.countDocuments()).toBe(0);
  });

  it('preserves the planned createdAt and updatedAt (Mongoose does not overwrite them)', async () => {
    await seed();
    const orders = await Order.find().lean();
    const oldest = Math.min(...orders.map((o) => o.createdAt.getTime()));
    // Everything is positioned relative to the 2026-06-15 anchor, not the wall clock.
    expect(oldest).toBeGreaterThanOrEqual(ANCHOR.getTime() - 60 * DAY);
    for (const o of orders) {
      expect(o.createdAt.getTime()).toBeLessThan(ANCHOR.getTime());
      expect(o.updatedAt.getTime()).toBe(o.statusHistory.at(-1).at.getTime());
    }
    const user = await User.findOne().lean();
    expect(user.createdAt.getTime()).toBe(ANCHOR.getTime() - 61 * DAY);
  });

  describe('internal consistency of every generated order', () => {
    let orders, menuById, usersById, anchorMs;

    beforeAll(async () => {
      await clearDb();
      await seed();
      orders = await Order.find().lean();
      menuById = new Map((await MenuItem.find().lean()).map((m) => [String(m._id), m]));
      usersById = new Map((await User.find().lean()).map((u) => [String(u._id), u]));
      anchorMs = ANCHOR.getTime();
    });

    it('status history: starts pending at createdAt, strictly increases, ends at the current status', () => {
      for (const o of orders) {
        const h = o.statusHistory;
        expect(h[0].status, o.idempotencyKey).toBe('pending');
        expect(h[0].at.getTime()).toBe(o.createdAt.getTime());
        expect(String(h[0].by)).toBe(String(o.customerId));
        expect(h.at(-1).status).toBe(o.status);
        for (let i = 1; i < h.length; i++) {
          expect(h[i].at.getTime(), o.idempotencyKey).toBeGreaterThan(h[i - 1].at.getTime());
        }
        expect(h.at(-1).at.getTime()).toBeLessThanOrEqual(anchorMs);
      }
    });

    it('every step is a legal move in the real transition table, by an allowed role', () => {
      for (const o of orders) {
        for (let i = 1; i < o.statusHistory.length; i++) {
          const from = o.statusHistory[i - 1].status;
          const { status: to, by } = o.statusHistory[i];
          const roles = TRANSITIONS[from]?.[to];
          expect(roles, `${o.idempotencyKey}: ${from}->${to}`).toBeDefined();
          expect(roles).toContain(usersById.get(String(by)).role);
        }
      }
    });

    it('readyAt equals the ready history entry, and exists only for orders that reached ready', () => {
      for (const o of orders) {
        const ready = o.statusHistory.find((h) => h.status === 'ready');
        if (ready) expect(o.readyAt.getTime(), o.idempotencyKey).toBe(ready.at.getTime());
        else expect(o.readyAt, o.idempotencyKey).toBeUndefined();
      }
    });

    it('version equals history length minus 1', () => {
      for (const o of orders) expect(o.version, o.idempotencyKey).toBe(o.statusHistory.length - 1);
    });

    it('delivered orders became ready 8 to 35 minutes after creation', () => {
      const delivered = orders.filter((o) => o.status === 'delivered');
      expect(delivered.length).toBeGreaterThan(0);
      for (const o of delivered) {
        const minutes = (o.readyAt.getTime() - o.createdAt.getTime()) / MIN;
        expect(minutes, o.idempotencyKey).toBeGreaterThanOrEqual(8);
        expect(minutes, o.idempotencyKey).toBeLessThanOrEqual(35);
      }
    });

    it('snapshots come from the seeded menu and the total is the sum of qty x priceSnapshot', () => {
      for (const o of orders) {
        expect(o.items.length).toBeGreaterThanOrEqual(1);
        expect(o.items.length).toBeLessThanOrEqual(30);
        expect(new Set(o.items.map((i) => String(i.menuItemId))).size).toBe(o.items.length);
        let sum = 0;
        for (const line of o.items) {
          const menuItem = menuById.get(String(line.menuItemId));
          expect(menuItem, o.idempotencyKey).toBeDefined();
          expect(line.nameSnapshot).toBe(menuItem.name);
          expect(line.priceSnapshot).toBe(menuItem.price);
          expect(line.qty).toBeGreaterThanOrEqual(1);
          expect(line.qty).toBeLessThanOrEqual(20);
          sum += line.qty * line.priceSnapshot;
        }
        expect(o.total, o.idempotencyKey).toBe(sum);
        expect(Number.isInteger(o.total)).toBe(true);
      }
    });

    it('keys are unique seed-<n> (8-64 chars), payment is paid_mock, customers are customers', () => {
      const keys = orders.map((o) => o.idempotencyKey);
      expect(new Set(keys).size).toBe(orders.length);
      for (const key of keys) {
        expect(key).toMatch(/^seed-\d{5}$/);
        expect(key.length).toBeGreaterThanOrEqual(8);
      }
      for (const o of orders) {
        expect(o.paymentStatus).toBe('paid_mock');
        expect(usersById.get(String(o.customerId)).role).toBe('customer');
        if (o.notes) expect(o.notes.length).toBeLessThanOrEqual(200);
      }
    });

    it('is mostly delivered, has some cancelled, and a few active orders from the last hour', () => {
      const count = (s) => orders.filter((o) => o.status === s).length;
      expect(count('delivered')).toBeGreaterThan(orders.length * 0.8);
      expect(count('cancelled')).toBeGreaterThan(0);
      const active = orders.filter((o) => ['pending', 'preparing', 'ready'].includes(o.status));
      expect(active).toHaveLength(4);
      expect(new Set(active.map((o) => o.status))).toEqual(
        new Set(['pending', 'preparing', 'ready']),
      );
      for (const o of active) {
        expect(anchorMs - o.createdAt.getTime()).toBeLessThanOrEqual(60 * MIN);
      }
      for (const o of orders.filter((x) => !active.includes(x))) {
        expect(anchorMs - o.createdAt.getTime()).toBeGreaterThanOrEqual(60 * MIN);
      }
    });

    it('spreads orders over the last 60 days with lunch and dinner peaks (IST)', () => {
      const days = new Set(orders.map((o) => Math.floor((anchorMs - o.createdAt.getTime()) / DAY)));
      expect(days.size).toBeGreaterThanOrEqual(45);
      for (const o of orders) {
        expect(anchorMs - o.createdAt.getTime()).toBeLessThanOrEqual(60 * DAY);
      }

      const hourIst = (o) => new Date(o.createdAt.getTime() + 5.5 * 60 * MIN).getUTCHours();
      const historical = orders.filter((o) => o.status === 'delivered' || o.status === 'cancelled');
      const peak = historical.filter((o) => [12, 13, 14, 19, 20, 21].includes(hourIst(o))).length;
      const afternoon = historical.filter((o) => [15, 16, 17].includes(hourIst(o))).length;
      expect(peak / historical.length).toBeGreaterThan(0.55);
      expect(peak).toBeGreaterThan(afternoon * 3);
    });
  });

  it('keeps the unique idempotency index working: duplicates fail and real orders still work', async () => {
    await seed();
    const indexes = await Order.collection.indexes();
    expect(indexes.find((i) => i.name === 'customerId_1_idempotencyKey_1')?.unique).toBe(true);

    const existing = await Order.findOne().lean();
    await expect(
      Order.collection.insertOne({ ...existing, _id: new mongoose.Types.ObjectId() }),
    ).rejects.toMatchObject({ code: 11000 });

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'customer@orderdesk.demo', password: DEMO_PASSWORD });
    const item = await MenuItem.findOne({ isAvailable: true }).lean();
    const place = () =>
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .set('Idempotency-Key', 'fresh-key-12345')
        .send({ items: [{ menuItemId: String(item._id), qty: 1 }] });
    expect((await place()).status).toBe(201);
    expect((await place()).status).toBe(200);
    expect(await Order.countDocuments()).toBe(301);
  });
});

describe('seed: determinism, idempotency and reset', () => {
  it('the same anchor produces identical documents, including ids and timestamps', async () => {
    await seed();
    const first = await snapshot();
    await seed({ reset: true, yes: true });
    expect(await snapshot()).toBe(first);
  });

  it('a different anchor produces different order times', async () => {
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

  it('skips when ANY of the three collections already has data', async () => {
    await MenuItem.create({ name: 'Lonely Item', category: 'Mains', price: 100 });
    expect((await seed()).status).toBe('skipped');
    expect(await User.countDocuments()).toBe(0);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('--reset requires --yes: without it nothing is touched', async () => {
    await seed();
    const before = await snapshot();
    await expect(seed({ reset: true })).rejects.toThrow(/--yes/);
    expect(await snapshot()).toBe(before);
  });

  it('--reset clears ONLY users, menu items and orders and reports a masked target', async () => {
    await seed();
    await User.create({ name: 'Stray User', email: 'stray@example.com', passwordHash: 'x' });
    const other = mongoose.connection.collection('knowledgedocs');
    await other.insertOne({ title: 'keep me' });

    const result = await seed({ reset: true, yes: true });
    expect(result.status).toBe('seeded');
    expect(await User.findOne({ email: 'stray@example.com' })).toBeNull();
    expect(await User.countDocuments()).toBe(11);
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
    expect(await User.countDocuments()).toBe(11);
  });

  it('rejects invalid --orders and --anchor values', async () => {
    for (const orders of [-1, 1.5, Number.NaN, 10_001]) {
      await expect(seed({ orders })).rejects.toThrow(/--orders/);
    }
    await expect(seed({ anchor: new Date('not a date') })).rejects.toThrow(/--anchor/);
    expect(await User.countDocuments()).toBe(0);
  });

  it('parseSeedArgs reads flags, applies defaults and rejects unknown flags', () => {
    expect(parseSeedArgs([])).toMatchObject({
      reset: false,
      yes: false,
      orders: 300,
      allowProduction: false,
    });
    expect(
      parseSeedArgs([
        '--reset',
        '--yes',
        '--orders',
        '50',
        '--anchor',
        '2026-06-15T10:30:00Z',
        '--allow-production',
      ]),
    ).toMatchObject({ reset: true, yes: true, orders: 50, allowProduction: true, anchor: ANCHOR });
    expect(() => parseSeedArgs(['--wipe'])).toThrow(SeedError);
    expect(Number.isNaN(parseSeedArgs(['--orders', 'abc']).orders)).toBe(true);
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
