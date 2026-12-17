import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Business } from '../src/models/Business.js';
import { decryptSecret } from '../src/services/secrets.js';
import { runSeed } from '../scripts/seed.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const ANCHOR = new Date('2026-06-15T10:30:00.000Z');
const seed = (options = {}) => runSeed({ now: ANCHOR, leads: 0, bcryptCost: 4, ...options });
const secrets = async () =>
  Object.fromEntries(
    (await Business.find().select('name +meta.secretEnc meta.verifyToken').lean()).map((b) => [
      b.name,
      {
        stored: b.meta.secretEnc,
        plain: decryptSecret(b.meta.secretEnc),
        token: b.meta.verifyToken,
      },
    ]),
  );

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe('seeded webhook secrets (PRD D9)', () => {
  it('every business gets its own random secret, stored encrypted and readable with the key', async () => {
    await seed();
    const all = Object.values(await secrets());
    expect(all).toHaveLength(3);
    for (const s of all) {
      expect(s.stored.startsWith('v1:')).toBe(true);
      expect(s.plain).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
      expect(s.stored).not.toContain(s.plain);
    }
    expect(new Set(all.map((s) => s.plain)).size).toBe(3);
  });

  it('two seed runs with the SAME seeded data produce DIFFERENT secrets, while the demo verify tokens stay identical', async () => {
    await seed();
    const first = await secrets();
    await seed({ reset: true, yes: true });
    const second = await secrets();
    for (const name of Object.keys(first)) {
      expect(second[name].plain, name).not.toBe(first[name].plain);
      expect(second[name].stored, name).not.toBe(first[name].stored);
      expect(second[name].token, name).toBe(first[name].token);
    }
  });
});
