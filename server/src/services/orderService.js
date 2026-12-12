import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { buildMeta, skipFor } from '../utils/pagination.js';

// The single source of truth for the order state machine (PRD section 10):
// TRANSITIONS[from][to] = roles allowed to make that move. delivered/cancelled are terminal.
export const TRANSITIONS = {
  pending: { preparing: ['staff', 'owner'], cancelled: ['customer', 'staff', 'owner'] },
  preparing: { ready: ['staff', 'owner'], cancelled: ['staff', 'owner'] },
  ready: { delivered: ['staff', 'owner'] },
  delivered: {},
  cancelled: {},
};

const invalidTransition = (from, to) =>
  new AppError('INVALID_TRANSITION', `Cannot move an order from ${from} to ${to}`);

// Throws INVALID_TRANSITION or FORBIDDEN, or returns if the move is allowed.
// - target nobody can ever reach (e.g. "pending") or pair not in the table -> INVALID_TRANSITION
// - target some role can reach but this role never can (customer -> "preparing") -> FORBIDDEN
// So a customer cancelling a non-pending order gets 409 (the pair is invalid), not 403.
export function assertTransitionAllowed(from, to, role) {
  const rolesForTarget = new Set(
    Object.values(TRANSITIONS).flatMap((targets) => targets[to] ?? []),
  );
  if (rolesForTarget.size === 0) throw invalidTransition(from, to);
  if (!rolesForTarget.has(role)) {
    throw new AppError('FORBIDDEN', 'You do not have permission to do this');
  }
  if (!TRANSITIONS[from]?.[to]?.includes(role)) throw invalidTransition(from, to);
}

export const toOrderDto = (order) => ({
  id: order._id.toString(),
  customerId: order.customerId.toString(),
  items: order.items.map((i) => ({
    menuItemId: i.menuItemId.toString(),
    nameSnapshot: i.nameSnapshot,
    priceSnapshot: i.priceSnapshot,
    qty: i.qty,
  })),
  total: order.total,
  status: order.status,
  statusHistory: order.statusHistory.map((h) => ({
    status: h.status,
    at: h.at,
    by: h.by?.toString(),
  })),
  readyAt: order.readyAt,
  paymentStatus: order.paymentStatus,
  notes: order.notes,
  version: order.version,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});

const orderNotFound = () => new AppError('NOT_FOUND', 'Order not found');

// Customers only ever see their own orders; another customer's order is a 404, not a 403,
// so its existence is not revealed.
const scopeFor = (actor) => (actor.role === 'customer' ? { customerId: actor.id } : {});

export async function createOrder({ customerId, idempotencyKey, items, notes }) {
  // Replays are answered first, before any menu checks, so a retry still works even if an
  // item sold out in between. The body of a replay is ignored.
  const existing = await Order.findOne({ customerId, idempotencyKey }).lean();
  if (existing) return { order: toOrderDto(existing), created: false };

  // One query for all lines.
  const menuItems = await MenuItem.find({ _id: { $in: items.map((l) => l.menuItemId) } }).lean();
  const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));

  const problems = [];
  items.forEach((line, index) => {
    const menuItem = byId.get(line.menuItemId);
    if (!menuItem || !menuItem.isAvailable) {
      problems.push({
        path: `items.${index}.menuItemId`,
        message: menuItem ? 'Menu item is unavailable' : 'Menu item not found',
        menuItemId: line.menuItemId,
      });
    }
  });
  if (problems.length > 0) {
    throw new AppError('VALIDATION_ERROR', 'Some items are unknown or unavailable', problems);
  }

  // Name and price are copied from the database; the total is computed here, never trusted.
  const orderItems = items.map((line) => {
    const menuItem = byId.get(line.menuItemId);
    return {
      menuItemId: menuItem._id,
      nameSnapshot: menuItem.name,
      priceSnapshot: menuItem.price,
      qty: line.qty,
    };
  });
  const total = orderItems.reduce((sum, i) => sum + i.priceSnapshot * i.qty, 0);

  try {
    const order = await Order.create({
      customerId,
      items: orderItems,
      total,
      idempotencyKey,
      notes,
      statusHistory: [{ status: 'pending', at: new Date(), by: customerId }],
    });
    return { order: toOrderDto(order), created: true };
  } catch (err) {
    // A parallel request with the same key won the race (unique index): return its order.
    if (err?.code === 11000) {
      const winner = await Order.findOne({ customerId, idempotencyKey }).lean();
      if (winner) return { order: toOrderDto(winner), created: false };
    }
    throw err;
  }
}

export async function listMyOrders(customerId, query) {
  const filter = { customerId };
  if (query.status) filter.status = query.status;
  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skipFor(query))
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter),
  ]);
  return { data: orders.map(toOrderDto), meta: buildMeta({ ...query, total }) };
}

export async function getOrder(orderId, actor) {
  const order = await Order.findOne({ _id: orderId, ...scopeFor(actor) }).lean();
  if (!order) throw orderNotFound();
  return toOrderDto(order);
}

const MAX_ATTEMPTS = 3;

// Generic, role-aware state change used by customer cancel now and the staff status endpoint
// in Sprint 2. Each attempt reads the order, validates the move against the table, then writes
// with an atomic findOneAndUpdate filtered on the status AND version it read. If another
// writer got in between, the filter matches nothing and we re-read and re-validate, so two
// racing moves can never both succeed and the order is never left half-updated.
// `expectedVersion` (optional) is the client's optimistic-concurrency check.
export async function transitionOrder({ orderId, to, actor, expectedVersion }) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const order = await Order.findOne({ _id: orderId, ...scopeFor(actor) }).lean();
    if (!order) throw orderNotFound();

    // Version first: a client holding a stale copy must get CONFLICT (with the current order
    // so it can refresh), even if the move it asked for no longer makes sense.
    if (expectedVersion !== undefined && order.version !== expectedVersion) {
      throw new AppError('CONFLICT', 'Order was updated by someone else', toOrderDto(order));
    }

    assertTransitionAllowed(order.status, to, actor.role);

    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: order.status, version: order.version },
      {
        $set: { status: to, ...(to === 'ready' && { readyAt: now }) },
        $inc: { version: 1 },
        $push: { statusHistory: { status: to, at: now, by: actor.id } },
      },
      { new: true },
    ).lean();
    if (updated) return toOrderDto(updated);
  }
  throw new AppError('CONFLICT', 'Order is being updated by someone else, please retry');
}

export const cancelOrder = (orderId, actor) => transitionOrder({ orderId, to: 'cancelled', actor });
