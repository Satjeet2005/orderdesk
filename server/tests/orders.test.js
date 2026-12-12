import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Order } from '../src/models/Order.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { createItem, createOrderFor } from './helpers/menu.js';

const app = createApp();
let customer, other, staff, owner, dosa, chai;

beforeAll(async () => {
  await startDb();
  await Order.init(); // unique idempotency index must exist before the parallel test
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  customer = await createUserWithRole('customer');
  other = await createUserWithRole('customer', 'other@example.com');
  staff = await createUserWithRole('staff');
  owner = await createUserWithRole('owner');
  dosa = await createItem({ name: 'Masala Dosa', price: 12000 });
  chai = await createItem({ name: 'Masala Chai', price: 2500 });
});

let keyCounter = 0;
const newKey = () => `test-key-${String(++keyCounter).padStart(6, '0')}`;

// Places an order over HTTP. Pass key === null to omit the header.
function place(who, body, key = newKey()) {
  const req = request(app).post('/api/v1/orders').send(body);
  if (who) req.set('Authorization', who.authHeader);
  if (key !== null) req.set('Idempotency-Key', key);
  return req;
}
const lines = (...pairs) => pairs.map(([item, qty]) => ({ menuItemId: String(item._id), qty }));
const basicBody = () => ({ items: lines([dosa, 2], [chai, 1]) });

describe('POST /orders: creation', () => {
  it('creates a pending, paid_mock order with a server-computed total and DB snapshots', async () => {
    const res = await place(customer, { ...basicBody(), notes: 'Less spicy' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      customerId: String(customer.user._id),
      status: 'pending',
      paymentStatus: 'paid_mock',
      total: 12000 * 2 + 2500,
      notes: 'Less spicy',
      version: 0,
    });
    expect(res.body.items).toEqual([
      { menuItemId: String(dosa._id), nameSnapshot: 'Masala Dosa', priceSnapshot: 12000, qty: 2 },
      { menuItemId: String(chai._id), nameSnapshot: 'Masala Chai', priceSnapshot: 2500, qty: 1 },
    ]);
    expect(res.body.statusHistory).toHaveLength(1);
    expect(res.body.statusHistory[0]).toMatchObject({
      status: 'pending',
      by: String(customer.user._id),
    });
    expect(res.body).not.toHaveProperty('idempotencyKey');
  });

  it('keeps old prices after the menu changes (snapshots)', async () => {
    const res = await place(customer, basicBody());
    await MenuItem.updateOne({ _id: dosa._id }, { price: 99900, name: 'Renamed' });
    const stored = await Order.findById(res.body.id);
    expect(stored.total).toBe(26500);
    expect(stored.items[0].nameSnapshot).toBe('Masala Dosa');
    expect(stored.items[0].priceSnapshot).toBe(12000);
  });

  it('rejects client-supplied price, total, status, customerId, version and other server fields', async () => {
    const [first] = basicBody().items;
    const bad = [
      { ...basicBody(), total: 1 },
      { ...basicBody(), price: 1 },
      { ...basicBody(), status: 'delivered' },
      { ...basicBody(), customerId: String(other.user._id) },
      { ...basicBody(), version: 5 },
      { ...basicBody(), paymentStatus: 'paid_mock' },
      { ...basicBody(), statusHistory: [] },
      { items: [{ ...first, price: 1 }] },
      { items: [{ ...first, priceSnapshot: 1 }] },
      { items: [{ ...first, nameSnapshot: 'Free' }] },
    ];
    for (const body of bad) {
      const res = await place(customer, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await Order.countDocuments()).toBe(0);
  });

  it('requires an Idempotency-Key header of 8-64 characters', async () => {
    for (const key of [null, 'short', 'x'.repeat(65)]) {
      const res = await place(customer, basicBody(), key);
      expect(res.status, String(key)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await place(customer, basicBody(), 'x'.repeat(8))).status).toBe(201);
    expect((await place(customer, basicBody(), 'y'.repeat(64))).status).toBe(201);
  });

  it('rejects unknown and unavailable items with 400, listing every offending id', async () => {
    const hidden = await createItem({ name: 'Sold Out', isAvailable: false });
    const ghost = String(new mongoose.Types.ObjectId());
    const res = await place(customer, {
      items: [...lines([dosa, 1], [hidden, 1]), { menuItemId: ghost, qty: 1 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const ids = res.body.error.details.map((d) => d.menuItemId).sort();
    expect(ids).toEqual([String(hidden._id), ghost].sort());
    expect(await Order.countDocuments()).toBe(0);
  });

  it('rejects duplicate lines (even with different id casing), bad qty, empty and oversized orders', async () => {
    const id = String(dosa._id);
    const cases = {
      duplicate: {
        items: [
          { menuItemId: id, qty: 1 },
          { menuItemId: id, qty: 2 },
        ],
      },
      duplicateCase: {
        items: [
          { menuItemId: id, qty: 1 },
          { menuItemId: id.toUpperCase(), qty: 1 },
        ],
      },
      qty0: { items: lines([dosa, 0]) },
      qty21: { items: lines([dosa, 21]) },
      qtyFraction: { items: lines([dosa, 1.5]) },
      qtyString: { items: [{ menuItemId: id, qty: '2' }] },
      empty: { items: [] },
      noItems: {},
      badId: { items: [{ menuItemId: 'nope', qty: 1 }] },
      thirtyOneLines: {
        items: Array.from({ length: 31 }, () => ({
          menuItemId: String(new mongoose.Types.ObjectId()),
          qty: 1,
        })),
      },
      longNotes: { ...basicBody(), notes: 'n'.repeat(201) },
    };
    for (const [name, body] of Object.entries(cases)) {
      const res = await place(customer, body);
      expect(res.status, name).toBe(400);
    }
    expect(await Order.countDocuments()).toBe(0);
  });

  it('accepts exactly 30 lines, qty 20 and 200-character notes', async () => {
    const items = await Promise.all(Array.from({ length: 30 }, () => createItem({ price: 100 })));
    const res = await place(customer, {
      items: items.map((item, i) => ({ menuItemId: String(item._id), qty: i === 0 ? 20 : 1 })),
      notes: 'n'.repeat(200),
    });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(100 * 20 + 100 * 29);
  });

  it('guests get 401; staff and owner get 403 and create nothing', async () => {
    expect((await place(null, basicBody())).status).toBe(401);
    expect((await place(staff, basicBody())).status).toBe(403);
    expect((await place(owner, basicBody())).status).toBe(403);
    expect(await Order.countDocuments()).toBe(0);
  });
});

describe('POST /orders: idempotency', () => {
  it('first call is 201, the same key again is 200 with the same order and no duplicate', async () => {
    const key = newKey();
    const first = await place(customer, basicBody(), key);
    const second = await place(customer, basicBody(), key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(await Order.countDocuments()).toBe(1);
  });

  it('a replay with a different body returns the original order unchanged', async () => {
    const key = newKey();
    const first = await place(customer, { items: lines([dosa, 1]) }, key);
    const replay = await place(customer, { items: lines([chai, 5]) }, key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.body.total).toBe(12000);
    expect(await Order.countDocuments()).toBe(1);
  });

  it('a replay still succeeds after an item became unavailable', async () => {
    const key = newKey();
    const first = await place(customer, basicBody(), key);
    await MenuItem.updateOne({ _id: dosa._id }, { isAvailable: false });
    const replay = await place(customer, basicBody(), key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
  });

  it('the key is scoped per customer: two customers can use the same key', async () => {
    const key = newKey();
    const a = await place(customer, basicBody(), key);
    const b = await place(other, basicBody(), key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.id).not.toBe(a.body.id);
  });

  it('5 parallel requests with the same key create exactly one order: one 201, four 200', async () => {
    const key = newKey();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => place(customer, basicBody(), key)),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(await Order.countDocuments()).toBe(1);
  });
});

describe('GET /orders/mine', () => {
  const mine = (who, qs = '') => {
    const req = request(app).get(`/api/v1/orders/mine${qs}`);
    return who ? req.set('Authorization', who.authHeader) : req;
  };

  it('lists only my orders, newest first, with pagination meta', async () => {
    const base = Date.now();
    for (let i = 0; i < 5; i++) {
      await createOrderFor(dosa, {
        customerId: customer.user._id,
        createdAt: new Date(base + i * 1000),
        notes: `order ${i}`,
      });
    }
    await createOrderFor(dosa, { customerId: other.user._id, notes: 'not mine' });

    const res = await mine(customer, '?limit=2&page=2');
    expect(res.status).toBe(200);
    expect(res.body.data.map((o) => o.notes)).toEqual(['order 2', 'order 1']);
    expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });

    const past = await mine(customer, '?page=9');
    expect(past.body.data).toEqual([]);
  });

  it('filters by a valid status and rejects an invalid one', async () => {
    await createOrderFor(dosa, { customerId: customer.user._id, status: 'pending' });
    await createOrderFor(dosa, { customerId: customer.user._id, status: 'delivered' });
    const res = await mine(customer, '?status=delivered');
    expect(res.body.data.map((o) => o.status)).toEqual(['delivered']);
    expect(res.body.meta.total).toBe(1);
    expect((await mine(customer, '?status=shipped')).status).toBe(400);
    expect((await mine(customer, '?status[$ne]=pending')).status).toBe(400);
  });

  it('requires a customer: 401 for guests, 403 for staff', async () => {
    expect((await mine(null)).status).toBe(401);
    expect((await mine(staff)).status).toBe(403);
  });
});

describe('GET /orders/:id', () => {
  const getOne = (who, id) => {
    const req = request(app).get(`/api/v1/orders/${id}`);
    return who ? req.set('Authorization', who.authHeader) : req;
  };

  it('owner of the order, staff and owner can read it', async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    for (const who of [customer, staff, owner]) {
      const res = await getOne(who, order._id);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(String(order._id));
    }
  });

  it("another customer's order is 404, indistinguishable from a missing one", async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    const theirs = await getOne(other, order._id);
    const missing = await getOne(other, new mongoose.Types.ObjectId());
    expect(theirs.status).toBe(404);
    expect(theirs.body).toEqual(missing.body);
  });

  it('401 for guests, 400 for a malformed id', async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    expect((await getOne(null, order._id)).status).toBe(401);
    expect((await getOne(customer, 'not-an-id')).status).toBe(400);
  });
});

describe('PATCH /orders/:id/cancel', () => {
  const cancel = (who, id) => {
    const req = request(app).patch(`/api/v1/orders/${id}/cancel`).send();
    return who ? req.set('Authorization', who.authHeader) : req;
  };

  it('cancels my own pending order and records version and history', async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    const res = await cancel(customer, order._id);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.version).toBe(1);
    expect(res.body.statusHistory.at(-1)).toMatchObject({
      status: 'cancelled',
      by: String(customer.user._id),
    });
  });

  it("another customer's order is 404 and stays untouched", async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    expect((await cancel(other, order._id)).status).toBe(404);
    expect((await Order.findById(order._id)).status).toBe('pending');
  });

  it('non-pending orders return 409 INVALID_TRANSITION', async () => {
    for (const status of ['preparing', 'ready', 'delivered', 'cancelled']) {
      const order = await createOrderFor(dosa, { customerId: customer.user._id, status });
      const res = await cancel(customer, order._id);
      expect(res.status, status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
      expect((await Order.findById(order._id)).status).toBe(status);
    }
  });

  it('cancelling twice: the second call is 409', async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    expect((await cancel(customer, order._id)).status).toBe(200);
    expect((await cancel(customer, order._id)).status).toBe(409);
  });

  it('5 parallel cancels: exactly one 200, four 409, version 1', async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    const results = await Promise.all(Array.from({ length: 5 }, () => cancel(customer, order._id)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect((await Order.findById(order._id)).version).toBe(1);
  });

  it('401 guest, 403 staff, 404 missing, 400 malformed id', async () => {
    const order = await createOrderFor(dosa, { customerId: customer.user._id });
    expect((await cancel(null, order._id)).status).toBe(401);
    expect((await cancel(staff, order._id)).status).toBe(403);
    expect((await cancel(customer, new mongoose.Types.ObjectId())).status).toBe(404);
    expect((await cancel(customer, 'bad')).status).toBe(400);
  });
});
