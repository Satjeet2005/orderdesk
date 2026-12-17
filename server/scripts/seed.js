import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { logger } from '../src/utils/logger.js';
import { randomToken } from '../src/utils/randomToken.js';
import { encryptSecret, secretsConfigured } from '../src/services/secrets.js';
import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { Lead } from '../src/models/Lead.js';
import { LeadTombstone } from '../src/models/LeadTombstone.js';
import { createRng, makeObjectId } from './seedRng.js';
import { generateLeads } from './seedLeads.js';
import { DEMO_AGENCY, DEMO_BUSINESSES, DEMO_PASSWORD, DEMO_USERS } from './seedData.js';

const SEED = 20260101; // fixed: same seed + same anchor = identical data
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
// Tenants are created before the oldest seeded lead (leads span 90 days).
const HISTORY_DAYS = 91;
const LEAD_BATCH = 300;
export const DEFAULT_LEADS = 1500;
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
        leads: { type: 'string', default: String(DEFAULT_LEADS) },
        now: { type: 'string' },
        anchor: { type: 'string' }, // older name of --now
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
    now: new Date(parsed.now ?? parsed.anchor ?? Date.now()),
    allowProduction: parsed['allow-production'],
  };
}

// Shows enough to recognise the target without printing the full hostname.
export const maskHost = (host = '') =>
  host.length > 6 ? `${host.slice(0, 2)}***${host.slice(-4)}` : '***';

// Deterministic random token (same seed + anchor = same value). The seeded form keys are demo
// links that are public on purpose; real businesses get cryptographically random keys.
const seededToken = (rng) =>
  Buffer.from(Array.from({ length: 24 }, () => rng.int(0, 255))).toString('base64url');

function buildTenants(rng, now, passwordHash) {
  const created = new Date(now.getTime() - (HISTORY_DAYS + 1) * DAY);
  const stamps = { createdAt: created, updatedAt: created };

  const agency = {
    _id: makeObjectId(rng),
    ...DEMO_AGENCY,
    isSandbox: false,
    isDemo: true,
    ...stamps,
  };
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
    // The verify token is a public demo value, so it comes from the seeded PRNG. The webhook
    // SECRET must not: a reproducible secret is a known secret. It is random at seed time and
    // stored encrypted, so it differs on every seed run (nobody is shown it; rotate to get one).
    meta: {
      verifyToken: seededToken(rng),
      secretEnc: encryptSecret(`whsec_${randomToken(32)}`),
      secretRotatedAt: created,
    },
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
 * connection and, by default, about 1,500 demo leads. Does nothing if any seeded collection already has data,
 * unless reset + yes. Reset clears ONLY the seeded collections: agencies, businesses, users.
 */
export async function runSeed({
  reset = false,
  yes = false,
  leads = 0,
  now = new Date(),
  allowProduction = false,
  isProduction = false,
  bcryptCost = 10,
} = {}) {
  if (isProduction && !allowProduction) {
    throw new SeedError('Refusing to seed while NODE_ENV=production. Pass --allow-production.');
  }
  if (!secretsConfigured()) {
    throw new SeedError(
      "SECRETS_ENC_KEY is not set (or is not 32 bytes of base64). The seed encrypts each business's webhook secret with it. Generate one with: openssl rand -base64 32",
    );
  }
  if (!Number.isInteger(leads) || leads < 0 || leads > MAX_LEADS) {
    throw new SeedError(`--leads must be an integer from 0 to ${MAX_LEADS}`);
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new SeedError('--now must be a valid ISO date');
  }
  if (reset && !yes) {
    throw new SeedError('--reset deletes the seeded collections. Add --yes to confirm.');
  }

  const target = `${mongoose.connection.name} on ${maskHost(mongoose.connection.host)}`;

  const existing = await Promise.all([
    Agency.estimatedDocumentCount(),
    Business.estimatedDocumentCount(),
    User.estimatedDocumentCount(),
    Lead.estimatedDocumentCount(),
  ]);
  if (existing.some((n) => n > 0) && !reset) {
    logger.info({ target }, 'Data already exists; nothing to do (use --reset --yes to recreate)');
    return { status: 'skipped', target };
  }

  if (reset) {
    logger.warn({ target }, 'Resetting agencies, businesses, users and leads');
    await Promise.all([
      Agency.deleteMany({}),
      Business.deleteMany({}),
      User.deleteMany({}),
      Lead.deleteMany({}),
      LeadTombstone.deleteMany({}),
    ]);
  }

  await Promise.all([Agency.init(), Business.init(), User.init(), Lead.init()]);

  const rng = createRng(SEED);
  // One hash is reused for every demo account (they all share the public demo password).
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, bcryptCost);
  const { agency, businesses, users } = buildTenants(rng, now, passwordHash);
  const started = Date.now();
  let seededLeads = 0;
  try {
    await Agency.insertMany([agency]);
    await Business.insertMany(businesses);
    await User.insertMany(users);
    if (leads > 0) {
      const docs = generateLeads({ now, tenants: { agency, businesses, users }, total: leads });
      for (let i = 0; i < docs.length; i += LEAD_BATCH) {
        await Lead.insertMany(docs.slice(i, i + LEAD_BATCH));
        seededLeads += Math.min(LEAD_BATCH, docs.length - i);
      }
    }
  } catch (err) {
    // Never leave a half-seeded database behind (the next run would say "already has data").
    // The ids are deterministic and the target was empty, so these are exactly this run's documents.
    await Promise.allSettled([
      Agency.deleteMany({ _id: agency._id }),
      Business.deleteMany({ _id: { $in: businesses.map((b) => b._id) } }),
      User.deleteMany({ _id: { $in: users.map((u) => u._id) } }),
      Lead.deleteMany({ agencyId: agency._id }),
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
    leads: seededLeads,
    seconds: Number(((Date.now() - started) / 1000).toFixed(2)),
  };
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
