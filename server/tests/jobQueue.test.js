import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { Job } from '../src/models/Job.js';
import {
  enqueue,
  claimNext,
  complete,
  fail,
  failExhaustedStuck,
  backoffMs,
  LOCK_MS,
} from '../src/jobs/queue.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const T0 = new Date('2026-12-17T10:00:00.000Z');
const at = (ms) => new Date(T0.getTime() + ms);
const agencyId = new mongoose.Types.ObjectId();
const add = (over = {}) =>
  enqueue({ type: 'triage_lead', payload: { leadId: 'x' }, runAt: T0, ...over });
const stored = (id) => Job.findById(id).lean();

beforeAll(async () => {
  await startDb();
  await Job.init(); // the unique partial index and the TTL index must exist before tests rely on them
});
afterAll(stopDb);
beforeEach(clearDb);

describe('Job model and indexes', () => {
  it('applies the documented defaults', async () => {
    const { job, created } = await enqueue({ type: 'triage_lead', agencyId });
    expect(created).toBe(true);
    expect(job).toMatchObject({
      status: 'queued',
      attempts: 0,
      maxAttempts: 4,
      payload: {},
      lockedUntil: null,
      agencyId,
    });
    expect(job.runAt).toBeInstanceOf(Date);
  });

  it('rejects an unknown job type', async () => {
    await expect(enqueue({ type: 'make_coffee' })).rejects.toThrow(/type/);
  });

  it('has the claim index, a unique partial dedupe index and a seven-day TTL on finishedAt', async () => {
    const idx = await Job.collection.indexes();
    const byKey = (key) => idx.find((i) => JSON.stringify(i.key) === JSON.stringify(key));
    expect(byKey({ status: 1, runAt: 1 })).toBeTruthy();
    expect(byKey({ dedupeKey: 1 })).toMatchObject({
      unique: true,
      partialFilterExpression: {
        dedupeKey: { $exists: true },
        status: { $in: ['queued', 'running'] },
      },
    });
    expect(byKey({ finishedAt: 1 })).toMatchObject({ expireAfterSeconds: 7 * 24 * 60 * 60 });
  });
});

describe('enqueue with a dedupeKey is idempotent', () => {
  it('five parallel enqueues of the same key create one job and all see it', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => add({ dedupeKey: 'triage:abc' })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => String(r.job._id))).size).toBe(1);
    expect(await Job.countDocuments()).toBe(1);
  });

  it('different keys and no key are independent', async () => {
    await add({ dedupeKey: 'a' });
    await add({ dedupeKey: 'b' });
    await add();
    await add();
    expect(await Job.countDocuments()).toBe(4);
  });

  it('holds while the job is queued or running, and frees the key once it is done or failed', async () => {
    const first = await add({ dedupeKey: 'k' });
    expect((await add({ dedupeKey: 'k' })).created).toBe(false);
    const claimed = await claimNext({ now: T0 });
    expect((await add({ dedupeKey: 'k' })).created).toBe(false); // running still holds it
    await complete(claimed, { now: at(1) });
    const second = await add({ dedupeKey: 'k' });
    expect(second.created).toBe(true);
    expect(String(second.job._id)).not.toBe(String(first.job._id));

    const c2 = await claimNext({ now: T0 });
    await fail(c2, 'bad_input', { now: at(2), retryable: false });
    expect((await add({ dedupeKey: 'k' })).created).toBe(true); // failed frees it too
  });
});

describe('claimNext', () => {
  it('claims only due jobs, oldest runAt first, and locks them', async () => {
    // inserted in the opposite order to runAt, so only a real sort puts `early` first
    const later = (await add({ runAt: at(5_000) })).job;
    const mid = (await add({ runAt: at(-1_000) })).job;
    const early = (await add({ runAt: at(-5_000) })).job;
    const a = await claimNext({ now: T0 });
    expect(String(a._id)).toBe(String(early._id));
    expect(a).toMatchObject({ status: 'running', attempts: 1 });
    expect(a.lockedUntil).toEqual(at(LOCK_MS));
    expect(a.lockId).toMatch(/^[0-9a-f]{24}$/);
    expect(String((await claimNext({ now: T0 }))._id)).toBe(String(mid._id));
    expect(await claimNext({ now: T0 })).toBeNull(); // `later` is not due
    expect(String((await claimNext({ now: at(5_000) }))._id)).toBe(String(later._id));
  });

  it('a stuck job and a queued job are taken in runAt order, whichever kind they are', async () => {
    const stuck = (await add({ runAt: at(-10_000) })).job;
    await claimNext({ now: at(-9_000) }); // its worker dies; the lock runs out at +51 s
    const queued = (await add({ runAt: at(-1_000) })).job;
    const first = await claimNext({ now: at(LOCK_MS + 1) });
    expect(String(first._id)).toBe(String(stuck._id)); // older runAt wins over "queued first"
    expect(String((await claimNext({ now: at(LOCK_MS + 1) }))._id)).toBe(String(queued._id));
  });

  it('ignores done and failed jobs and running jobs with a live lock', async () => {
    await add();
    const j = await claimNext({ now: T0 });
    expect(await claimNext({ now: at(LOCK_MS - 1) })).toBeNull(); // lock still valid
    await complete(j, { now: at(10) });
    expect(await claimNext({ now: at(LOCK_MS * 2) })).toBeNull();
  });

  it('two jobs may share a runAt and are still taken in a stable order', async () => {
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push(String((await add()).job._id));
    const got = [];
    for (let i = 0; i < 5; i += 1) got.push(String((await claimNext({ now: T0 }))._id));
    expect(got).toEqual(ids);
  });
});

describe('atomic claim: no job is ever run twice', () => {
  it('ten parallel claims on one job: exactly one wins', async () => {
    for (let round = 0; round < 8; round += 1) {
      await clearDb();
      await add();
      const claims = await Promise.all(Array.from({ length: 10 }, () => claimNext({ now: T0 })));
      expect(claims.filter(Boolean), `round ${round}`).toHaveLength(1);
    }
  });

  it('eight workers draining forty jobs: every job is claimed exactly once', async () => {
    for (let round = 0; round < 4; round += 1) {
      await clearDb();
      for (let i = 0; i < 40; i += 1) await add({ payload: { n: i } });
      const taken = [];
      const drain = async () => {
        for (;;) {
          const job = await claimNext({ now: T0 });
          if (!job) return;
          taken.push(String(job._id));
        }
      };
      await Promise.all(Array.from({ length: 8 }, drain));
      expect(taken, `round ${round}`).toHaveLength(40);
      expect(new Set(taken).size).toBe(40);
      expect((await Job.find().lean()).every((j) => j.attempts === 1)).toBe(true);
    }
  });
});

describe('complete and the claim lock', () => {
  it('marks done, stamps finishedAt and clears the lock and any old error', async () => {
    await add();
    const job = await claimNext({ now: T0 });
    expect(await complete(job, { now: at(500) })).toBe(true);
    expect(await stored(job._id)).toMatchObject({
      status: 'done',
      finishedAt: at(500),
      lockedUntil: null,
      lockId: null,
    });
  });

  it('a worker that lost its claim cannot complete or fail the job', async () => {
    await add();
    const slow = await claimNext({ now: T0 });
    const takeover = await claimNext({ now: at(LOCK_MS + 1) }); // lock expired, another worker takes it
    expect(takeover.attempts).toBe(2);
    expect(await complete(slow, { now: at(LOCK_MS + 2) })).toBe(false);
    expect((await fail(slow, 'late', { now: at(LOCK_MS + 2) })).outcome).toBe('lost');
    expect(await stored(slow._id)).toMatchObject({ status: 'running', lockId: takeover.lockId });
    expect(await complete(takeover, { now: at(LOCK_MS + 3) })).toBe(true);
  });

  it('completing twice is harmless (the second is a no-op)', async () => {
    await add();
    const job = await claimNext({ now: T0 });
    expect(await complete(job)).toBe(true);
    expect(await complete(job)).toBe(false);
  });
});

describe('backoff and max attempts', () => {
  it('backoffMs is 2^attempts * 10 seconds', () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([20_000, 40_000, 80_000]);
  });

  it('retries at 20s, 40s, 80s and fails for good on the 4th failure', async () => {
    await add();
    let clock = T0;
    const waits = [];
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const job = await claimNext({ now: clock });
      expect(job.attempts).toBe(attempt);
      const res = await fail(job, 'upstream_error', { now: clock });
      if (attempt < 4) {
        expect(res.outcome).toBe('queued');
        waits.push(res.runAt.getTime() - clock.getTime());
        expect(await claimNext({ now: new Date(res.runAt.getTime() - 1) })).toBeNull(); // not yet
        clock = res.runAt;
      } else {
        expect(res.outcome).toBe('failed');
      }
    }
    expect(waits).toEqual([20_000, 40_000, 80_000]);
    expect(await Job.findOne().lean()).toMatchObject({
      status: 'failed',
      attempts: 4,
      lastError: 'upstream_error',
      finishedAt: clock,
    });
    expect(await claimNext({ now: at(10 * 3600_000) })).toBeNull();
  });

  it('maxAttempts is honoured per job', async () => {
    await add({ maxAttempts: 1 });
    const job = await claimNext({ now: T0 });
    expect((await fail(job, 'boom', { now: T0 })).outcome).toBe('failed');
  });

  it('a non-retryable failure fails at once, with attempts left', async () => {
    await add();
    const job = await claimNext({ now: T0 });
    expect((await fail(job, 'bad_input', { now: T0, retryable: false })).outcome).toBe('failed');
    expect(await stored(job._id)).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('a deferral puts the job back for later and gives the attempt back', async () => {
    await add({ maxAttempts: 1 });
    for (let i = 0; i < 5; i += 1) {
      const job = await claimNext({ now: at(i * 3000) });
      expect(job.attempts).toBe(1); // never climbs past the limit, however often it is deferred
      const res = await fail(job, 'too_soon', { now: at(i * 3000), deferMs: 2500 });
      expect(res).toEqual({ outcome: 'queued', runAt: at(i * 3000 + 2500) });
    }
    expect(await Job.findOne().lean()).toMatchObject({ status: 'queued', attempts: 0 });
  });

  it('lastError is only ever a short code, never free text', async () => {
    const cases = [
      ['Failed for Rahul Sharma 9876543210', 'error'],
      ['', 'error'],
      [undefined, 'error'],
      ['UPPER', 'error'],
      ['x'.repeat(60), 'error'],
      ['budget_exhausted', 'budget_exhausted'],
    ];
    for (const [input, expected] of cases) {
      await clearDb();
      await add();
      const job = await claimNext({ now: T0 });
      await fail(job, input, { now: T0 });
      expect((await Job.findOne().lean()).lastError).toBe(expected);
    }
  });
});

describe('stuck-lock recovery', () => {
  it('a running job whose worker died is taken again after the lock expires, not before', async () => {
    await add();
    const dead = await claimNext({ now: T0 }); // worker "crashes" here and never reports back
    expect(dead.attempts).toBe(1);
    expect(await claimNext({ now: at(LOCK_MS) })).toBeNull(); // lockedUntil < now is strict
    const again = await claimNext({ now: at(LOCK_MS + 1) });
    expect(String(again._id)).toBe(String(dead._id));
    expect(again.attempts).toBe(2);
    expect(again.lockId).not.toBe(dead.lockId);
  });

  it('a job whose worker keeps dying is not run past maxAttempts: it is failed as lock_expired', async () => {
    await add({ maxAttempts: 2 });
    let clock = T0;
    await claimNext({ now: clock }); // attempt 1, dies
    clock = at(LOCK_MS + 1);
    await claimNext({ now: clock }); // attempt 2, dies
    clock = at(2 * LOCK_MS + 2);
    expect(await claimNext({ now: clock })).toBeNull(); // would be attempt 3 of 2: refused
    const failed = await failExhaustedStuck({ now: clock });
    expect(failed).toHaveLength(1);
    expect(await Job.findOne().lean()).toMatchObject({
      status: 'failed',
      lastError: 'lock_expired',
      attempts: 2,
      finishedAt: clock,
    });
    expect(await failExhaustedStuck({ now: clock })).toHaveLength(0); // idempotent
  });

  it('leaves running jobs with a live lock alone', async () => {
    await add({ maxAttempts: 1 });
    await claimNext({ now: T0 });
    expect(await failExhaustedStuck({ now: at(LOCK_MS - 1) })).toHaveLength(0);
    expect((await Job.findOne().lean()).status).toBe('running');
  });
});
