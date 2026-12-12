import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { logger } from '../src/utils/logger.js';
import { User } from '../src/models/User.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Order } from '../src/models/Order.js';
import { createRng } from './seedRng.js';
import { DEMO_PASSWORD, DEMO_USERS, EXTRA_CUSTOMERS, MENU, ORDER_NOTES } from './seedData.js';

const SEED = 20260101; // fixed: same seed + same anchor = identical data
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const IST_OFFSET_MS = 5.5 * 60 * MIN; // India has no DST, so a fixed offset is exact
const HISTORY_DAYS = 60;
const MAX_ORDERS = 10_000;

// Error for bad arguments or a refused run: the CLI prints it and exits 1.
export class SeedError extends Error {}

export function parseSeedArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      options: {
        reset: { type: 'boolean', default: false },
        yes: { type: 'boolean', default: false },
        orders: { type: 'string', default: '300' },
        anchor: { type: 'string' },
        'allow-production': { type: 'boolean', default: false },
      },
    }).values;
  } catch (err) {
    throw new SeedError(err.message);
  }
  return {
    reset: parsed.reset,
    yes: parsed.yes,
    orders: Number(parsed.orders),
    anchor: parsed.anchor === undefined ? new Date() : new Date(parsed.anchor),
    allowProduction: parsed['allow-production'],
  };
}

// Shows enough to recognise the target without printing the full hostname.
export const maskHost = (host = '') =>
  host.length > 6 ? `${host.slice(0, 2)}***${host.slice(-4)}` : '***';

function makeObjectId(rng) {
  // Deterministic ids, so a re-seed with the same anchor reproduces identical documents.
  return new mongoose.Types.ObjectId(
    Buffer.from(Array.from({ length: 12 }, () => rng.int(0, 255))),
  );
}

function buildUsers(rng, anchor, passwordHash) {
  const created = new Date(anchor.getTime() - (HISTORY_DAYS + 1) * DAY);
  return [...DEMO_USERS, ...EXTRA_CUSTOMERS].map((u) => ({
    _id: makeObjectId(rng),
    ...u,
    passwordHash,
    createdAt: created,
    updatedAt: created,
  }));
}

function buildMenu(rng, anchor) {
  const created = new Date(anchor.getTime() - (HISTORY_DAYS + 1) * DAY);
  return MENU.map(({ popularity: _popularity, ...item }) => ({
    _id: makeObjectId(rng),
    isAvailable: true,
    ...item,
    createdAt: created,
    updatedAt: created,
  }));
}

// Minutes after IST midnight: ~40% lunch around 13:00, ~45% dinner around 20:00, rest spread out.
function pickMinuteOfDay(rng) {
  for (;;) {
    const roll = rng.next();
    let minute;
    if (roll < 0.4) minute = rng.normal(13 * 60, 45);
    else if (roll < 0.85) minute = rng.normal(20 * 60, 60);
    else minute = rng.int(11 * 60, 22 * 60 + 30);
    minute = Math.round(minute);
    if (minute >= 11 * 60 && minute <= 23 * 60) return minute;
  }
}

function pickHistoricalCreatedAt(rng, anchorMs, todayStartMs) {
  for (;;) {
    const daysAgo = rng.int(0, HISTORY_DAYS - 1);
    const dayStart = todayStartMs - daysAgo * DAY;
    const weekday = new Date(dayStart + IST_OFFSET_MS).getUTCDay(); // 0 Sun .. 6 Sat
    const busy = weekday === 0 || weekday === 5 || weekday === 6;
    if (!rng.chance(busy ? 1 : 0.75)) continue;

    const t = dayStart + pickMinuteOfDay(rng) * MIN + rng.int(0, MIN - 1);
    // Historical orders finished before the "last hour" window that active orders live in.
    if (t <= anchorMs - 60 * MIN && t >= anchorMs - HISTORY_DAYS * DAY) return t;
  }
}

function pickItems(rng, menu) {
  const available = menu.filter((m) => m.isAvailable);
  const weights = available.map((m) => MENU.find((d) => d.name === m.name).popularity);
  const lineCount = rng.weighted([1, 2, 3, 4], [0.35, 0.35, 0.2, 0.1]);
  const chosen = [];
  const pool = [...available];
  const poolWeights = [...weights];
  for (let i = 0; i < lineCount; i++) {
    const item = rng.weighted(pool, poolWeights);
    const idx = pool.indexOf(item);
    pool.splice(idx, 1);
    poolWeights.splice(idx, 1);
    chosen.push({
      menuItemId: item._id,
      nameSnapshot: item.name,
      priceSnapshot: item.price,
      qty: rng.weighted([1, 2, 3], [0.65, 0.25, 0.1]),
    });
  }
  return chosen;
}

// Builds the status timeline. `steps` is a list of [status, atMs, byUserId]; each entry is
// later than the previous one, and the order's fields are derived from the last entry.
function finishOrder({ items, customerId, createdAtMs, steps, notes }) {
  const statusHistory = steps.map(([status, atMs, by]) => ({ status, at: new Date(atMs), by }));
  const last = statusHistory.at(-1);
  const ready = statusHistory.find((h) => h.status === 'ready');
  return {
    customerId,
    items,
    total: items.reduce((sum, i) => sum + i.priceSnapshot * i.qty, 0),
    status: last.status,
    statusHistory,
    ...(ready && { readyAt: ready.at }),
    paymentStatus: 'paid_mock',
    ...(notes && { notes }),
    version: statusHistory.length - 1,
    createdAt: new Date(createdAtMs),
    updatedAt: last.at,
  };
}

function buildOrders(rng, { count, anchor, menu, customers, staffId }) {
  const anchorMs = anchor.getTime();
  const todayStartMs = Math.floor((anchorMs + IST_OFFSET_MS) / DAY) * DAY - IST_OFFSET_MS;
  const activeCount = Math.min(4, Math.floor(count / 10));
  // The demo customer gets a bigger share so the demo login has a rich order history.
  const customerWeights = customers.map((c) => (c.email === 'customer@orderdesk.demo' ? 3 : 1));

  const common = () => ({
    customerId: rng.weighted(customers, customerWeights)._id,
    items: pickItems(rng, menu),
    notes: rng.chance(0.1) ? rng.pick(ORDER_NOTES) : undefined,
  });

  const orders = [];

  // Active orders, all created within the last hour so the board has something live.
  const activeStatuses = ['pending', 'preparing', 'ready', 'preparing'];
  for (let i = 0; i < activeCount; i++) {
    const status = activeStatuses[i % activeStatuses.length];
    const base = common();
    let createdAtMs;
    const steps = [];
    if (status === 'pending') {
      createdAtMs = anchorMs - rng.int(1, 20) * MIN;
      steps.push(['pending', createdAtMs, base.customerId]);
    } else if (status === 'preparing') {
      createdAtMs = anchorMs - rng.int(8, 40) * MIN;
      steps.push(['pending', createdAtMs, base.customerId]);
      steps.push(['preparing', createdAtMs + rng.int(1, 5) * MIN, staffId]);
    } else {
      createdAtMs = anchorMs - rng.int(25, 55) * MIN;
      steps.push(['pending', createdAtMs, base.customerId]);
      steps.push(['preparing', createdAtMs + rng.int(1, 5) * MIN, staffId]);
      steps.push(['ready', createdAtMs + rng.int(8, 20) * MIN + rng.int(0, MIN - 1), staffId]);
    }
    orders.push(finishOrder({ ...base, createdAtMs, steps }));
  }

  // Historical orders: mostly delivered, some cancelled.
  for (let i = activeCount; i < count; i++) {
    const base = common();
    const createdAtMs = pickHistoricalCreatedAt(rng, anchorMs, todayStartMs);
    const steps = [['pending', createdAtMs, base.customerId]];
    const preparingAt = createdAtMs + rng.int(MIN, 5 * MIN);

    if (rng.chance(0.08)) {
      if (rng.chance(0.7)) {
        // Cancelled while still pending, by the customer or by staff.
        const by = rng.chance(0.6) ? base.customerId : staffId;
        steps.push(['cancelled', createdAtMs + rng.int(MIN, 20 * MIN), by]);
      } else {
        steps.push(['preparing', preparingAt, staffId]);
        steps.push(['cancelled', preparingAt + rng.int(MIN, 10 * MIN), staffId]);
      }
    } else {
      // Ready 8 to 35 minutes after the order was placed.
      const readyAt = createdAtMs + rng.int(8 * MIN, 35 * MIN - 1);
      steps.push(['preparing', preparingAt, staffId]);
      steps.push(['ready', readyAt, staffId]);
      steps.push(['delivered', readyAt + rng.int(2 * MIN, 15 * MIN), staffId]);
    }
    orders.push(finishOrder({ ...base, createdAtMs, steps }));
  }

  // Oldest first, so seed-00001 is the oldest order. The key is 10 chars (schema needs 8-64).
  orders.sort((a, b) => a.createdAt - b.createdAt);
  return orders.map((order, i) => ({
    _id: makeObjectId(rng),
    idempotencyKey: `seed-${String(i + 1).padStart(5, '0')}`,
    ...order,
  }));
}

/**
 * Seeds users, menu items and orders into the CURRENT mongoose connection.
 * Does nothing if any of the three collections already has data, unless reset + yes are set.
 * Reset clears ONLY those three collections.
 */
export async function runSeed({
  reset = false,
  yes = false,
  orders = 300,
  anchor = new Date(),
  allowProduction = false,
  isProduction = false,
  bcryptCost = 10,
} = {}) {
  if (isProduction && !allowProduction) {
    throw new SeedError('Refusing to seed while NODE_ENV=production. Pass --allow-production.');
  }
  if (!Number.isInteger(orders) || orders < 0 || orders > MAX_ORDERS) {
    throw new SeedError(`--orders must be an integer from 0 to ${MAX_ORDERS}`);
  }
  if (!(anchor instanceof Date) || Number.isNaN(anchor.getTime())) {
    throw new SeedError('--anchor must be a valid ISO date');
  }
  if (reset && !yes) {
    throw new SeedError('--reset deletes users, menu items and orders. Add --yes to confirm.');
  }

  const target = `${mongoose.connection.name} on ${maskHost(mongoose.connection.host)}`;

  const existing = await Promise.all([
    User.estimatedDocumentCount(),
    MenuItem.estimatedDocumentCount(),
    Order.estimatedDocumentCount(),
  ]);
  if (existing.some((n) => n > 0) && !reset) {
    logger.info({ target }, 'Data already exists; nothing to do (use --reset --yes to recreate)');
    return { status: 'skipped', target };
  }

  if (reset) {
    logger.warn({ target }, 'Resetting users, menuitems and orders');
    await Promise.all([User.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
  }

  // Make sure indexes (notably the unique idempotency index) exist before inserting.
  await Promise.all([User.init(), MenuItem.init(), Order.init()]);

  const rng = createRng(SEED);
  // One hash is reused for every demo account (they all share the public demo password).
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptCost);
  const users = buildUsers(rng, anchor, passwordHash);
  const menu = buildMenu(rng, anchor);
  const customers = users.filter((u) => u.role === 'customer');
  const staffId = users.find((u) => u.role === 'staff')._id;
  const orderDocs = buildOrders(rng, { count: orders, anchor, menu, customers, staffId });

  await User.insertMany(users);
  await MenuItem.insertMany(menu);
  if (orderDocs.length > 0) await Order.insertMany(orderDocs);

  const summary = { users: users.length, menuItems: menu.length, orders: orderDocs.length };
  logger.info({ target, ...summary }, 'Seed complete');
  return { status: 'seeded', target, ...summary };
}

async function main() {
  try {
    const options = parseSeedArgs(process.argv.slice(2));
    await connectDb();
    await runSeed({ ...options, isProduction: env.NODE_ENV === 'production' });
  } catch (err) {
    if (err instanceof SeedError) logger.error(err.message);
    else logger.error({ err }, 'Seed failed');
    process.exitCode = 1;
  } finally {
    await disconnectDb();
  }
}

// Run only when executed directly (node scripts/seed.js), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
