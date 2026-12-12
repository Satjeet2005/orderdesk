import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { logger } from '../src/utils/logger.js';
import { User } from '../src/models/User.js';
import { createRng } from './seedRng.js';
import { DEMO_PASSWORD, DEMO_USERS } from './seedData.js';

const SEED = 20260101; // fixed: same seed + same anchor = identical data
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const HISTORY_DAYS = 60;
const MAX_LEADS = 10_000;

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

function buildUsers(rng, anchor, passwordHash) {
  const created = new Date(anchor.getTime() - (HISTORY_DAYS + 1) * DAY);
  return DEMO_USERS.map((u) => ({
    _id: makeObjectId(rng),
    ...u,
    passwordHash,
    createdAt: created,
    updatedAt: created,
  }));
}

/**
 * Seeds demo users into the CURRENT mongoose connection (agencies, businesses and leads join
 * in later slices). Does nothing if the users collection already has data, unless reset + yes.
 * Reset clears ONLY the seeded collections.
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

  const existing = await User.estimatedDocumentCount();
  if (existing > 0 && !reset) {
    logger.info({ target }, 'Data already exists; nothing to do (use --reset --yes to recreate)');
    return { status: 'skipped', target };
  }

  if (reset) {
    logger.warn({ target }, 'Resetting users');
    await User.deleteMany({});
  }

  await User.init();

  const rng = createRng(SEED);
  // One hash is reused for every demo account (they all share the public demo password).
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptCost);
  const users = buildUsers(rng, anchor, passwordHash);
  await User.insertMany(users);

  if (leads > 0) logger.info('--leads is accepted but leads are seeded from Sprint 1');
  const summary = { users: users.length };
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
