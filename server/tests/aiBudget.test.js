import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { AiUsage } from '../src/models/AiUsage.js';
import {
  GLOBAL_QUOTA_TZ,
  dayKey,
  agencyLimit,
  reserveCall,
  releaseCall,
  recordTokens,
  usageToday,
} from '../src/services/ai/budget.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const NOW = new Date('2026-12-17T10:00:00.000Z'); // 15:30 in Asia/Kolkata
const cfg = (over = {}) => ({
  ...env,
  TZ_APP: 'Asia/Kolkata',
  AI_DAILY_CALLS_PER_AGENCY: 10,
  AI_DAILY_CALLS_SANDBOX_AGENCY: 4,
  AI_DAILY_CALLS_GLOBAL: 10_000,
  AI_MIN_INTERVAL_MS: 0,
  ...over,
});
const newAgency = () => new mongoose.Types.ObjectId();
const callsOf = async (agencyId, day = '2026-12-17') =>
  (await AiUsage.findOne({ agencyId, day }).lean())?.calls ?? 0;
const reserve = (agencyId, over = {}, opts = {}) =>
  reserveCall(
    { agencyId, isSandbox: opts.isSandbox ?? false },
    { now: opts.now ?? NOW, config: cfg(over) },
  );

beforeAll(async () => {
  await startDb();
  await AiUsage.init();
});
afterAll(stopDb);
beforeEach(clearDb);

describe('dayKey: the day is in TZ_APP, not UTC', () => {
  it('Asia/Kolkata flips at 18:30 UTC', () => {
    expect(dayKey(new Date('2026-12-17T18:29:59.999Z'), 'Asia/Kolkata')).toBe('2026-12-17');
    expect(dayKey(new Date('2026-12-17T18:30:00.000Z'), 'Asia/Kolkata')).toBe('2026-12-18');
    expect(dayKey(new Date('2026-12-17T18:30:00.000Z'), 'UTC')).toBe('2026-12-17');
  });
  it('zero-pads month and day and defaults to the configured zone', () => {
    expect(dayKey(new Date('2026-01-05T04:00:00Z'), 'Asia/Kolkata')).toBe('2026-01-05');
    expect(dayKey(NOW)).toBe(dayKey(NOW, env.TZ_APP));
  });
});

describe('limits', () => {
  it('sandbox agencies get the lower limit', () => {
    expect(agencyLimit({ isSandbox: false }, cfg())).toBe(10);
    expect(agencyLimit({ isSandbox: true }, cfg())).toBe(4);
  });
  it('the shipped defaults are 40 / 25 / 250 / 6000 ms (6 s keeps clear of a 15-per-minute limit)', () => {
    expect(env.AI_DAILY_CALLS_PER_AGENCY).toBe(40);
    expect(env.AI_DAILY_CALLS_SANDBOX_AGENCY).toBe(25);
    expect(env.AI_DAILY_CALLS_GLOBAL).toBe(250);
    expect(env.AI_MIN_INTERVAL_MS).toBe(6000);
  });
});

describe('per-agency daily reservation', () => {
  it('allows exactly `limit` calls, then refuses with agency_cap', async () => {
    const a = newAgency();
    for (let i = 0; i < 10; i += 1) expect((await reserve(a)).ok).toBe(true);
    expect(await reserve(a)).toEqual({ ok: false, reason: 'agency_cap' });
    expect(await reserve(a)).toEqual({ ok: false, reason: 'agency_cap' });
    expect(await callsOf(a)).toBe(10);
  });

  it('a sandbox agency stops at its lower limit', async () => {
    const a = newAgency();
    const results = [];
    for (let i = 0; i < 6; i += 1) results.push((await reserve(a, {}, { isSandbox: true })).ok);
    expect(results).toEqual([true, true, true, true, false, false]);
  });

  it('agencies do not share an allowance', async () => {
    const [a, b] = [newAgency(), newAgency()];
    for (let i = 0; i < 10; i += 1) await reserve(a);
    expect((await reserve(a)).ok).toBe(false);
    expect((await reserve(b)).ok).toBe(true);
  });

  it('a new day starts a new allowance (the day follows TZ_APP)', async () => {
    const a = newAgency();
    const lateIst = new Date('2026-12-17T18:29:00Z'); // 23:59 IST, still the 17th
    const nextIst = new Date('2026-12-17T18:31:00Z'); // 00:01 IST, the 18th
    for (let i = 0; i < 10; i += 1) await reserve(a, {}, { now: lateIst });
    expect((await reserve(a, {}, { now: lateIst })).ok).toBe(false);
    expect((await reserve(a, {}, { now: nextIst })).ok).toBe(true);
    expect(await callsOf(a, '2026-12-17')).toBe(10);
    expect(await callsOf(a, '2026-12-18')).toBe(1);
  });

  it('a limit of 0 refuses without writing anything', async () => {
    const a = newAgency();
    expect(await reserve(a, { AI_DAILY_CALLS_PER_AGENCY: 0 })).toEqual({
      ok: false,
      reason: 'agency_cap',
    });
    expect(await AiUsage.countDocuments()).toBe(0);
  });

  it('30 parallel callers for a limit of 10: exactly 10 get through, however often it is tried', async () => {
    for (let round = 0; round < 8; round += 1) {
      const a = newAgency(); // a fresh agency each round also races on creating the day's document
      const results = await Promise.all(Array.from({ length: 30 }, () => reserve(a)));
      expect(
        results.filter((r) => r.ok),
        `round ${round}`,
      ).toHaveLength(10);
      expect(await callsOf(a)).toBe(10);
    }
  });

  it('parallel callers across many agencies each get exactly their own allowance', async () => {
    const agencies = Array.from({ length: 5 }, newAgency);
    const results = await Promise.all(
      agencies.flatMap((a) =>
        Array.from({ length: 14 }, () => reserve(a).then((r) => [String(a), r.ok])),
      ),
    );
    for (const a of agencies) {
      expect(results.filter(([id, ok]) => id === String(a) && ok)).toHaveLength(10);
    }
  });
});

describe('global cap', () => {
  it('stops everyone at the cap, and the agencies that were refused keep their slots', async () => {
    const agencies = Array.from({ length: 6 }, newAgency);
    const results = await Promise.all(
      agencies.flatMap((a) =>
        Array.from({ length: 4 }, () => reserve(a, { AI_DAILY_CALLS_GLOBAL: 7 }).then((r) => r)),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(7);
    expect(results.filter((r) => !r.ok).every((r) => r.reason === 'global_cap')).toBe(true);
    const total = (await Promise.all(agencies.map((a) => callsOf(a)))).reduce((s, n) => s + n, 0);
    expect(total).toBe(7); // refused calls were refunded to their agency
    expect(await callsOf(null)).toBe(7);
  });

  it('a global cap of 0 refuses everything', async () => {
    expect(await reserve(newAgency(), { AI_DAILY_CALLS_GLOBAL: 0 })).toEqual({
      ok: false,
      reason: 'global_cap',
    });
  });
});

describe('minimum interval between calls (deployment-wide)', () => {
  const spaced = { AI_MIN_INTERVAL_MS: 4000 };
  const at = (ms) => ({ now: new Date(NOW.getTime() + ms) });

  it('a call too soon after the last is deferred with the time to wait, and costs the agency nothing', async () => {
    const a = newAgency();
    expect((await reserve(a, spaced, at(0))).ok).toBe(true);
    const early = await reserve(a, spaced, at(1000));
    expect(early).toEqual({ ok: false, reason: 'too_soon', retryAfterMs: 3000 });
    expect(await callsOf(a)).toBe(1);
    expect((await reserve(a, spaced, at(3999))).ok).toBe(false);
    expect((await reserve(a, spaced, at(4000))).ok).toBe(true);
    expect(await callsOf(a)).toBe(2);
  });

  it('applies across agencies', async () => {
    expect((await reserve(newAgency(), spaced, at(0))).ok).toBe(true);
    expect((await reserve(newAgency(), spaced, at(500))).reason).toBe('too_soon');
  });

  it('ten simultaneous callers: exactly one goes first', async () => {
    for (let round = 0; round < 6; round += 1) {
      await clearDb();
      const results = await Promise.all(
        Array.from({ length: 10 }, () => reserve(newAgency(), spaced, at(0))),
      );
      expect(
        results.filter((r) => r.ok),
        `round ${round}`,
      ).toHaveLength(1);
      expect(results.filter((r) => r.reason === 'too_soon')).toHaveLength(9);
    }
  });

  it('with an interval of 0 nothing is ever too soon', async () => {
    const a = newAgency();
    for (let i = 0; i < 5; i += 1)
      expect((await reserve(a, { AI_MIN_INTERVAL_MS: 0 })).ok).toBe(true);
  });
});

describe('releaseCall, recordTokens, usageToday', () => {
  it('releaseCall gives a slot back to the agency and to the deployment, never below zero', async () => {
    const a = newAgency();
    const r = await reserve(a);
    await releaseCall({ agencyId: a, day: r.day });
    expect(await callsOf(a)).toBe(0);
    expect(await callsOf(null)).toBe(0);
    await releaseCall({ agencyId: a, day: r.day });
    expect(await callsOf(a)).toBe(0);
  });

  it('recordTokens adds up for the agency and the deployment and ignores junk', async () => {
    const a = newAgency();
    const { day } = await reserve(a);
    await recordTokens({ agencyId: a, day, inputTokens: 120, outputTokens: 30 });
    await recordTokens({ agencyId: a, day, inputTokens: 80, outputTokens: 20 });
    await recordTokens({ agencyId: a, day, inputTokens: -5, outputTokens: 1.5 });
    await recordTokens({ agencyId: a, day, inputTokens: '9', outputTokens: NaN });
    expect(await AiUsage.findOne({ agencyId: a, day }).lean()).toMatchObject({
      inputTokens: 200,
      outputTokens: 50,
      calls: 1,
    });
    expect(await AiUsage.findOne({ agencyId: null, day }).lean()).toMatchObject({
      inputTokens: 200,
      outputTokens: 50,
    });
  });

  it('usageToday reports calls and the limit for the agency', async () => {
    const a = newAgency();
    await reserve(a);
    await reserve(a);
    expect(await usageToday({ agencyId: a }, { now: NOW, config: cfg() })).toEqual({
      day: '2026-12-17',
      calls: 2,
      limit: 10,
    });
    expect(
      await usageToday({ agencyId: newAgency(), isSandbox: true }, { now: NOW, config: cfg() }),
    ).toEqual({
      day: '2026-12-17',
      calls: 0,
      limit: 4,
    });
  });

  it('AiUsage holds counters only: one unique document per agency and day', async () => {
    const a = newAgency();
    await reserve(a);
    await expect(AiUsage.create({ agencyId: a, day: '2026-12-17' })).rejects.toThrow(
      /duplicate|E11000/,
    );
    await expect(AiUsage.create({ agencyId: a, day: 'today' })).rejects.toThrow(/day/);
    const allowed = [
      '_id',
      '__v',
      'agencyId',
      'day',
      'calls',
      'inputTokens',
      'outputTokens',
      'lastCallAt',
    ];
    const keys = Object.keys(await AiUsage.findOne({ agencyId: a }).lean());
    expect(keys.filter((k) => !allowed.includes(k))).toEqual([]); // counters only, nothing else can appear
  });
});

describe('AI_DEMO_RESERVE: public triage may not use the calls kept for signed-in people', () => {
  const withReserve = (reserve, over = {}) => ({
    AI_DAILY_CALLS_PER_AGENCY: 10,
    AI_DEMO_RESERVE: reserve,
    ...over,
  });
  const go = (agencyId, origin, over, opts = {}) =>
    reserveCall(
      { agencyId, isSandbox: opts.isSandbox ?? false, origin },
      { now: NOW, config: cfg(over) },
    );

  it('limit 10, reserve 4: public gets 6, then a signed-in action gets the other 4', async () => {
    const a = newAgency();
    const pub = [];
    for (let i = 0; i < 8; i += 1) pub.push((await go(a, 'public', withReserve(4))).ok);
    expect(pub).toEqual([true, true, true, true, true, true, false, false]);
    const auth = [];
    for (let i = 0; i < 6; i += 1) auth.push((await go(a, 'auth', withReserve(4))).ok);
    expect(auth).toEqual([true, true, true, true, false, false]);
    expect(await callsOf(a)).toBe(10);
  });

  it('a refused public call says agency_cap, like any exhausted allowance', async () => {
    const a = newAgency();
    for (let i = 0; i < 6; i += 1) await go(a, 'public', withReserve(4));
    expect(await go(a, 'public', withReserve(4))).toEqual({ ok: false, reason: 'agency_cap' });
  });

  it('30 parallel public callers: exactly limit - reserve get through, however often it is tried', async () => {
    for (let round = 0; round < 8; round += 1) {
      const a = newAgency();
      const results = await Promise.all(
        Array.from({ length: 30 }, () => go(a, 'public', withReserve(4))),
      );
      expect(
        results.filter((r) => r.ok),
        `round ${round}`,
      ).toHaveLength(6);
      expect(await callsOf(a)).toBe(6);
    }
  });

  it('a bot flood of public calls cannot take the reserve: the visitor Re-run still gets in', async () => {
    for (let round = 0; round < 8; round += 1) {
      const a = newAgency();
      await Promise.all(Array.from({ length: 40 }, () => go(a, 'public', withReserve(4))));
      const rerun = await Promise.all(
        Array.from({ length: 4 }, () => go(a, 'auth', withReserve(4))),
      );
      expect(
        rerun.filter((r) => r.ok),
        `round ${round}`,
      ).toHaveLength(4);
    }
  });

  it('public and signed-in callers racing together: never more than the limit, never more than limit - reserve for public', async () => {
    for (let round = 0; round < 8; round += 1) {
      const a = newAgency();
      const tagged = await Promise.all([
        ...Array.from({ length: 25 }, () =>
          go(a, 'public', withReserve(4)).then((r) => ['public', r.ok]),
        ),
        ...Array.from({ length: 25 }, () =>
          go(a, 'auth', withReserve(4)).then((r) => ['auth', r.ok]),
        ),
      ]);
      const ok = (who) => tagged.filter(([o, k]) => o === who && k).length;
      expect(ok('public') + ok('auth'), `round ${round}`).toBe(10);
      expect(ok('public')).toBeLessThanOrEqual(6);
      expect(await callsOf(a)).toBe(10);
    }
  });

  it('a reserve of 0 means no difference; a reserve at or above the limit means public gets nothing', async () => {
    const zero = newAgency();
    const zeroResults = await Promise.all(
      Array.from({ length: 12 }, () => go(zero, 'public', withReserve(0))),
    );
    expect(zeroResults.filter((r) => r.ok)).toHaveLength(10);
    const all = newAgency();
    expect((await go(all, 'public', withReserve(10))).ok).toBe(false);
    expect((await go(all, 'public', withReserve(99))).ok).toBe(false);
    expect((await go(all, 'auth', withReserve(99))).ok).toBe(true);
  });

  it('applies to the lower sandbox limit too (4 - 3 = 1 public call)', async () => {
    const a = newAgency();
    const over = withReserve(3, { AI_DAILY_CALLS_SANDBOX_AGENCY: 4 });
    expect((await go(a, 'public', over, { isSandbox: true })).ok).toBe(true);
    expect((await go(a, 'public', over, { isSandbox: true })).ok).toBe(false);
    expect((await go(a, 'auth', over, { isSandbox: true })).ok).toBe(true);
  });

  it('the default origin is signed-in (a call nobody labelled is not throttled by the reserve)', async () => {
    const a = newAgency();
    const results = [];
    for (let i = 0; i < 10; i += 1) results.push((await reserve(a, withReserve(4))).ok);
    expect(results.every(Boolean)).toBe(true);
  });

  it('the shipped default reserve is 10', () => {
    expect(env.AI_DEMO_RESERVE).toBe(10);
  });
});

describe('the deployment-wide counter follows the Pacific day (Google resets quota at midnight PT)', () => {
  const g = (iso) => ({ now: new Date(iso) });
  const globalCalls = async (day) =>
    (await AiUsage.findOne({ agencyId: null, day }).lean())?.calls ?? 0;

  it('the quota time zone is America/Los_Angeles, the agency day stays on TZ_APP', () => {
    expect(GLOBAL_QUOTA_TZ).toBe('America/Los_Angeles');
  });

  it('winter: the global cap resets at 08:00 UTC (midnight PST), not at midnight India or UTC', async () => {
    const cap = { AI_DAILY_CALLS_GLOBAL: 2 };
    const a = newAgency();
    const b = newAgency();
    const c = newAgency();
    const before = await reserve(a, cap, g('2026-12-17T07:58:00Z'));
    const before2 = await reserve(b, cap, g('2026-12-17T07:59:00Z'));
    expect([before.ok, before2.ok]).toEqual([true, true]);
    expect(before.globalDay).toBe('2026-12-16');
    // One second before midnight Pacific: still yesterday's quota, so the cap holds.
    expect(await reserve(c, cap, g('2026-12-17T07:59:59Z'))).toEqual({
      ok: false,
      reason: 'global_cap',
    });
    // Midnight Pacific: a new quota day.
    const after = await reserve(c, cap, g('2026-12-17T08:00:00Z'));
    expect(after).toMatchObject({ ok: true, globalDay: '2026-12-17' });
    expect(await globalCalls('2026-12-16')).toBe(2);
    expect(await globalCalls('2026-12-17')).toBe(1);
  });

  it('summer (daylight saving): the reset is at 07:00 UTC', async () => {
    const cap = { AI_DAILY_CALLS_GLOBAL: 1 };
    expect((await reserve(newAgency(), cap, g('2026-07-15T06:59:00Z'))).globalDay).toBe(
      '2026-07-14',
    );
    expect(await reserve(newAgency(), cap, g('2026-07-15T06:59:30Z'))).toMatchObject({
      ok: false,
      reason: 'global_cap',
    });
    expect((await reserve(newAgency(), cap, g('2026-07-15T07:00:00Z'))).globalDay).toBe(
      '2026-07-15',
    );
  });

  it('the agency allowance does NOT reset at the Pacific midnight: it stays on the India day', async () => {
    const a = newAgency();
    const over = { AI_DAILY_CALLS_PER_AGENCY: 1 };
    expect((await reserve(a, over, g('2026-12-17T07:59:00Z'))).ok).toBe(true); // 13:29 IST
    expect(await reserve(a, over, g('2026-12-17T08:01:00Z'))).toEqual({
      ok: false,
      reason: 'agency_cap',
    }); // 13:31 IST, same IST day
    expect((await reserve(a, over, g('2026-12-17T18:31:00Z'))).ok).toBe(true); // 00:01 IST next day
  });

  it("a refused global call does not use up the next Pacific day's quota, and tokens land on the global day they belong to", async () => {
    const a = newAgency();
    const r = await reserve(a, {}, g('2026-12-17T07:59:00Z'));
    await recordTokens({
      agencyId: a,
      day: r.day,
      globalDay: r.globalDay,
      inputTokens: 5,
      outputTokens: 7,
    });
    expect((await AiUsage.findOne({ agencyId: null, day: '2026-12-16' }).lean()).inputTokens).toBe(
      5,
    );
    expect(await AiUsage.findOne({ agencyId: null, day: '2026-12-17' }).lean()).toBeNull();
    await releaseCall({ agencyId: a, day: r.day, globalDay: r.globalDay });
    expect(await globalCalls('2026-12-16')).toBe(0);
  });
});
