import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Order, ORDER_STATUSES } from '../src/models/Order.js';
import { transitionOrder, TRANSITIONS } from '../src/services/orderService.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { createItem, createOrderFor } from './helpers/menu.js';

const app = createApp();
let item, customer, staff, owner, staff2;
const actorOf = ({ user }) => ({ id: String(user._id), role: user.role });

beforeAll(async () => {
  await startDb();
  await Order.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  item = await createItem();
  customer = await createUserWithRole('customer');
  staff = await createUserWithRole('staff');
  staff2 = await createUserWithRole('staff', 'staff2@example.com');
  owner = await createUserWithRole('owner');
});

const pendingOrder = (overrides = {}) =>
  createOrderFor(item, { customerId: customer.user._id, ...overrides });

// Written out by hand, NOT derived from TRANSITIONS, so a mistake in the table is caught.
const ALLOWED = {
  'pending>preparing': ['staff', 'owner'],
  'pending>cancelled': ['customer', 'staff', 'owner'],
  'preparing>ready': ['staff', 'owner'],
  'preparing>cancelled': ['staff', 'owner'],
  'ready>delivered': ['staff', 'owner'],
};
function expectedOutcome(from, to, role) {
  if (ALLOWED[`${from}>${to}`]?.includes(role)) return 'ok';
  // Customers can never perform staff actions at all.
  if (role === 'customer' && ['preparing', 'ready', 'delivered'].includes(to)) return 'FORBIDDEN';
  return 'INVALID_TRANSITION';
}

describe('transition table', () => {
  it('has exactly the five allowed moves from PRD section 10 (and terminal end states)', () => {
    const flat = Object.entries(TRANSITIONS).flatMap(([from, targets]) =>
      Object.entries(targets).map(([to, roles]) => `${from}>${to}:${[...roles].sort()}`),
    );
    expect(flat.sort()).toEqual(
      [
        'pending>preparing:owner,staff',
        'pending>cancelled:customer,owner,staff',
        'preparing>ready:owner,staff',
        'preparing>cancelled:owner,staff',
        'ready>delivered:owner,staff',
      ].sort(),
    );
    expect(TRANSITIONS.delivered).toEqual({});
    expect(TRANSITIONS.cancelled).toEqual({});
  });
});

describe('transitionOrder: full matrix (every from, to and role)', () => {
  for (const from of ORDER_STATUSES) {
    for (const role of ['customer', 'staff', 'owner']) {
      for (const to of ORDER_STATUSES) {
        const outcome = expectedOutcome(from, to, role);
        it(`${role}: ${from} -> ${to} is ${outcome}`, async () => {
          const who = { customer, staff, owner }[role];
          const order = await pendingOrder({ status: from });

          const run = () => transitionOrder({ orderId: order._id, to, actor: actorOf(who) });
          if (outcome === 'ok') {
            const result = await run();
            expect(result.status).toBe(to);
            expect(result.version).toBe(1);
            expect(result.statusHistory.at(-1)).toMatchObject({
              status: to,
              by: String(who.user._id),
            });
            expect(Boolean(result.readyAt)).toBe(to === 'ready');
          } else {
            await expect(run()).rejects.toMatchObject({ code: outcome });
            const untouched = await Order.findById(order._id);
            expect(untouched.status).toBe(from);
            expect(untouched.version).toBe(0);
            expect(untouched.statusHistory).toHaveLength(0);
          }
        });
      }
    }
  }
});

describe('transitionOrder: ownership and versions', () => {
  it("a customer cannot transition someone else's order (404)", async () => {
    const order = await pendingOrder({ customerId: new mongoose.Types.ObjectId() });
    await expect(
      transitionOrder({ orderId: order._id, to: 'cancelled', actor: actorOf(customer) }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a stale expectedVersion returns CONFLICT with the current order in details', async () => {
    const order = await pendingOrder();
    await transitionOrder({ orderId: order._id, to: 'preparing', actor: actorOf(staff) });

    const err = await transitionOrder({
      orderId: order._id,
      to: 'ready',
      actor: actorOf(staff2),
      expectedVersion: 0,
    }).catch((e) => e);
    expect(err.code).toBe('CONFLICT');
    expect(err.status).toBe(409);
    expect(err.details).toMatchObject({ id: String(order._id), status: 'preparing', version: 1 });
    expect((await Order.findById(order._id)).status).toBe('preparing');
  });

  it('a matching expectedVersion succeeds', async () => {
    const order = await pendingOrder();
    const result = await transitionOrder({
      orderId: order._id,
      to: 'preparing',
      actor: actorOf(staff),
      expectedVersion: 0,
    });
    expect(result.version).toBe(1);
  });

  it('walks the happy path with an increasing version and a full history', async () => {
    const order = await pendingOrder();
    for (const to of ['preparing', 'ready', 'delivered']) {
      await transitionOrder({ orderId: order._id, to, actor: actorOf(staff) });
    }
    const saved = await Order.findById(order._id);
    expect(saved.version).toBe(3);
    expect(saved.statusHistory.map((h) => h.status)).toEqual(['preparing', 'ready', 'delivered']);
    expect(saved.readyAt).toBeInstanceOf(Date);
  });
});

describe('transitionOrder: concurrency', () => {
  it('two staff with the same version: exactly one succeeds, the other gets CONFLICT', async () => {
    for (let i = 0; i < 10; i++) {
      const order = await pendingOrder();
      const results = await Promise.allSettled(
        [staff, staff2].map((who) =>
          transitionOrder({
            orderId: order._id,
            to: 'preparing',
            actor: actorOf(who),
            expectedVersion: 0,
          }),
        ),
      );
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(failed[0].reason.code).toBe('CONFLICT');
      expect((await Order.findById(order._id)).version).toBe(1);
    }
  });

  it('two staff without a version both asking for the same move: one wins, one INVALID_TRANSITION', async () => {
    const order = await pendingOrder();
    const results = await Promise.allSettled(
      [staff, staff2].map((who) =>
        transitionOrder({ orderId: order._id, to: 'preparing', actor: actorOf(who) }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected');
    expect(failed.reason.code).toBe('INVALID_TRANSITION');
    expect((await Order.findById(order._id)).version).toBe(1);
  });

  it('customer cancel vs staff "preparing" on one pending order: exactly one wins, state stays consistent', async () => {
    const outcomes = new Set();
    for (let i = 0; i < 20; i++) {
      const order = await pendingOrder();
      const [cancelRes, prepResult] = await Promise.all([
        request(app)
          .patch(`/api/v1/orders/${order._id}/cancel`)
          .set('Authorization', customer.authHeader)
          .send(),
        transitionOrder({ orderId: order._id, to: 'preparing', actor: actorOf(staff) }).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error }),
        ),
      ]);

      const cancelWon = cancelRes.status === 200;
      const prepWon = prepResult.ok;
      expect(cancelWon !== prepWon, `iteration ${i}: exactly one must win`).toBe(true);
      if (!cancelWon) {
        expect(cancelRes.status).toBe(409);
        expect(cancelRes.body.error.code).toBe('INVALID_TRANSITION');
      }
      if (!prepWon) expect(prepResult.error.code).toBe('INVALID_TRANSITION');

      const saved = await Order.findById(order._id);
      const finalStatus = cancelWon ? 'cancelled' : 'preparing';
      expect(saved.status).toBe(finalStatus);
      expect(saved.version).toBe(1);
      expect(saved.statusHistory.map((h) => h.status)).toEqual([finalStatus]);
      outcomes.add(finalStatus);
    }
    // Not asserted: which side wins is up to timing. Both are valid outcomes.
    expect(outcomes.size).toBeGreaterThan(0);
  });
});
