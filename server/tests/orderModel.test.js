import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { Order } from '../src/models/Order.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createItem, validOrderInput } from './helpers/menu.js';

beforeAll(async () => {
  await startDb();
  await Order.init();
});
afterAll(stopDb);
beforeEach(clearDb);

describe('Order schema', () => {
  it('applies defaults: pending, paid_mock, version 0', async () => {
    const order = await Order.create(validOrderInput(await createItem()));
    expect(order.status).toBe('pending');
    expect(order.paymentStatus).toBe('paid_mock');
    expect(order.version).toBe(0);
    expect(order.statusHistory).toEqual([]);
  });

  it('rejects empty items, bad qty, non-integer money, short idempotency key', async () => {
    const item = await createItem();
    const base = validOrderInput(item);
    const bad = [
      { ...base, items: [] },
      { ...base, items: [{ ...base.items[0], qty: 0 }] },
      { ...base, items: [{ ...base.items[0], qty: 21 }] },
      { ...base, items: [{ ...base.items[0], priceSnapshot: 99.5 }] },
      { ...base, total: 10.5 },
      { ...base, idempotencyKey: 'short' },
      { ...base, status: 'shipped' },
    ];
    for (const input of bad) {
      await expect(Order.create(input)).rejects.toThrow();
    }
  });

  it('enforces one order per (customerId, idempotencyKey)', async () => {
    const item = await createItem();
    const input = validOrderInput(item);
    await Order.create(input);
    await expect(Order.create(input)).rejects.toMatchObject({ code: 11000 });
    // Same key for a different customer is fine.
    await Order.create({ ...input, customerId: new mongoose.Types.ObjectId() });
  });
});
