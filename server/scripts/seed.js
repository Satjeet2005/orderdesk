import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { logger } from '../src/utils/logger.js';
import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { createRng } from './seedRng.js';
import { DEMO_AGENCY, DEMO_BUSINESSES, DEMO_PASSWORD, DEMO_USERS } from './seedData.js';

const SEED = 20260101; // fixed: same seed + same anchor = identical data
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const HISTORY_DAYS = 60;
const MAX_LEADS = 10_000;
export const LEADS_NOTICE = '--leads is not used yet: leads are seeded from Sprint 1';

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
        leads: { type: 'string', default: '0' },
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
    leads: Number(parsed.leads),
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

// Deterministic random token (same seed + anchor = same value). The seeded form keys are demo
// links that are public on purpose; real businesses get cryptographically random keys.
const seededToken = (rng) =>
  Buffer.from(Array.from({ length: 24 }, () => rng.int(0, 255))).toString('base64url');

function buildTenants(rng, anchor, passwordHash) {
  const created = new Date(anchor.getTime() - (HISTORY_DAYS + 1) * DAY);
  const stamps = { createdAt: created, updatedAt: created };

  const agency = { _id: makeObjectId(rng), ...DEMO_AGENCY, isSandbox: false, ...stamps };
  const businesses = DEMO_BUSINESSES.map(({ key, ...fields }) => ({
    _id: makeObjectId(rng),
    key,
    agencyId: agency._id,
    ...fields,
    form: {
      publicKey: seededToken(rng),
      askBudget: true,
      askTimeline: true,
      consentVersion: 1,
      isEnabled: true,
    },
    meta: { verifyToken: seededToken(rng) },
    isArchived: false,
    ...stamps,
  }));
  const users = DEMO_USERS.map(({ business, ...u }) => ({
    _id: makeObjectId(rng),
    ...u,
    passwordHash,
    agencyId: agency._id,
    businessId: business ? businesses.find((b) => b.key === business)._id : null,
    isActive: true,
    mustChangePassword: false,
    isDemoAccount: true,
    ...stamps,
  }));
  agency.createdBy = users[0]._id;
  return { agency, businesses: businesses.map(({ key: _key, ...b }) => b), users };
}

/**
 * Seeds the demo agency, its three businesses and the demo users into the CURRENT mongoose
 * connection (leads join in Sprint 1). Does nothing if any seeded collection already has data,
 * unless reset + yes. Reset clears ONLY the seeded collections: agencies, businesses, users.
 */
export async function runSeed({
  reset = false,
  yes = false,
  leads = 0,
  anchor = new Date(),
  allowProduction = false,
  isProduction = false,
  bcryptCost = 10,
} = {}) {
  if (isProduction && !allowProduction) {
    throw new SeedError('Refusing to seed while NODE_ENV=production. Pass --allow-production.');
  }
  if (!Number.isInteger(leads) || leads < 0 || leads > MAX_LEADS) {
    throw new SeedError(`--leads must be an integer from 0 to ${MAX_LEADS}`);
  }
  if (!(anchor instanceof Date) || Number.isNaN(anchor.getTime())) {
    throw new SeedError('--anchor must be a valid ISO date');
  }
  if (reset && !yes) {
    throw new SeedError('--reset deletes the seeded collections. Add --yes to confirm.');
  }

  const target = `${mongoose.connection.name} on ${maskHost(mongoose.connection.host)}`;

  const existing = await Promise.all([
    Agency.estimatedDocumentCount(),
    Business.estimatedDocumentCount(),
    User.estimatedDocumentCount(),
  ]);
  if (existing.some((n) => n > 0) && !reset) {
    logger.info({ target }, 'Data already exists; nothing to do (use --reset --yes to recreate)');
    return { status: 'skipped', target };
  }

  if (reset) {
    logger.warn({ target }, 'Resetting agencies, businesses and users');
    await Promise.all([Agency.deleteMany({}), Business.deleteMany({}), User.deleteMany({})]);
  }

  await Promise.all([Agency.init(), Business.init(), User.init()]);

  const rng = createRng(SEED);
  // One hash is reused for every demo account (they all share the public demo password).
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptCost);
  const { agency, businesses, users } = buildTenants(rng, anchor, passwordHash);
  try {
    await Agency.insertMany([agency]);
    await Business.insertMany(businesses);
    await User.insertMany(users);
  } catch (err) {
    // Never leave a half-seeded database behind (the next run would say "already has data").
    // The ids are deterministic and the target was empty, so these are exactly this run's documents.
    await Promise.allSettled([
      Agency.deleteMany({ _id: agency._id }),
      Business.deleteMany({ _id: { $in: businesses.map((b) => b._id) } }),
      User.deleteMany({ _id: { $in: users.map((u) => u._id) } }),
    ]);
    logger.error({ target }, 'Seed failed part-way; the documents it had inserted were removed');
    throw err;
  }

  const result = {
    status: 'seeded',
    target,
    agencies: 1,
    businesses: businesses.length,
    users: users.length,
    leads: 0,
  };
  if (leads > 0) {
    logger.warn({ requested: leads }, LEADS_NOTICE);
    result.notice = `${LEADS_NOTICE} (requested ${leads}, seeded 0)`;
  }
  logger.info(result, 'Seed complete');
  return result;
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
