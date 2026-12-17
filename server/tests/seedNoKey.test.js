import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// A server environment with no SECRETS_ENC_KEY at all.
vi.mock('../src/config/env.js', async (importOriginal) => {
  const m = await importOriginal();
  return { ...m, env: Object.freeze({ ...m.env, SECRETS_ENC_KEY: undefined }) };
});

import { Agency } from '../src/models/Agency.js';
import { Business } from '../src/models/Business.js';
import { runSeed, SeedError } from '../scripts/seed.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe('the seed without SECRETS_ENC_KEY', () => {
  it('fails with a clear message and writes nothing', async () => {
    const err = await runSeed({ leads: 0, bcryptCost: 4 }).catch((e) => e);
    expect(err).toBeInstanceOf(SeedError);
    expect(err.message).toMatch(/SECRETS_ENC_KEY is not set/);
    expect(err.message).toMatch(/openssl rand -base64 32/);
    expect(await Agency.countDocuments()).toBe(0);
    expect(await Business.countDocuments()).toBe(0);
  });
});
