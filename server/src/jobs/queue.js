import { randomBytes } from 'node:crypto';
import { Job, ACTIVE_JOB_STATUSES } from '../models/Job.js';

// MongoDB-backed job queue (PRD 13.5). Every state change is ONE atomic findOneAndUpdate/updateOne
// whose filter carries the condition, so two workers (or two server instances) can never both run
// a job and a slow worker can never overwrite a job someone else has taken over.

export const LOCK_MS = 60_000;
const BACKOFF_BASE_MS = 10_000;
const ERROR_CODE = /^[a-z][a-z0-9_]{0,39}$/;

/** Wait before retry number `attempts` (attempts already includes the one that just failed). */
export const backoffMs = (attempts) => 2 ** attempts * BACKOFF_BASE_MS;

// lastError is stored and shown, so it must be a short code, never free text from an exception.
const safeCode = (code) => (typeof code === 'string' && ERROR_CODE.test(code) ? code : 'error');

/**
 * Adds a job. With a `dedupeKey`, a second enqueue while a job with that key is queued or running
 * returns that job instead of adding another (`created: false`).
 */
export async function enqueue({
  type,
  payload = {},
  agencyId,
  runAt,
  dedupeKey,
  maxAttempts,
} = {}) {
  const doc = { type, payload, runAt: runAt ?? new Date() };
  if (agencyId) doc.agencyId = agencyId;
  if (dedupeKey) doc.dedupeKey = dedupeKey;
  if (maxAttempts) doc.maxAttempts = maxAttempts;
  try {
    const job = await Job.create(doc);
    return { job: job.toObject(), created: true };
  } catch (err) {
    if (err?.code !== 11000 || !dedupeKey) throw err;
    const existing = await Job.findOne({ dedupeKey, status: { $in: ACTIVE_JOB_STATUSES } }).lean();
    // The holder finished between our insert and our read: try once more, it is free now.
    if (!existing) return enqueue({ type, payload, agencyId, runAt, dedupeKey, maxAttempts });
    return { job: existing, created: false };
  }
}

/**
 * Takes the next due job, atomically: a queued job whose runAt has passed, or a running job whose
 * lock has expired (its worker died) and that still has attempts left. Returns the job with the
 * new lock, or null. `attempts` is incremented by the claim itself.
 */
export async function claimNext({ now = new Date(), lockMs = LOCK_MS } = {}) {
  const lockId = randomBytes(12).toString('hex');
  return Job.findOneAndUpdate(
    {
      $or: [
        { status: 'queued', runAt: { $lte: now } },
        {
          status: 'running',
          lockedUntil: { $lt: now },
          $expr: { $lt: ['$attempts', '$maxAttempts'] },
        },
      ],
    },
    {
      $set: { status: 'running', lockedUntil: new Date(now.getTime() + lockMs), lockId },
      $inc: { attempts: 1 },
    },
    { sort: { runAt: 1, _id: 1 }, returnDocument: 'after' },
  ).lean();
}

/**
 * Running jobs whose lock expired and that have used every attempt are dead: their worker kept
 * dying on them. Mark them failed. Returns the jobs it failed, so the caller can tell the owner.
 */
export async function failExhaustedStuck({ now = new Date() } = {}) {
  const stuck = await Job.find({
    status: 'running',
    lockedUntil: { $lt: now },
    $expr: { $gte: ['$attempts', '$maxAttempts'] },
  }).lean();
  const failed = [];
  for (const job of stuck) {
    const res = await Job.updateOne(
      { _id: job._id, status: 'running', lockId: job.lockId, lockedUntil: { $lt: now } },
      {
        $set: {
          status: 'failed',
          finishedAt: now,
          lockedUntil: null,
          lockId: null,
          lastError: 'lock_expired',
        },
      },
    );
    if (res.modifiedCount === 1)
      failed.push({ ...job, status: 'failed', lastError: 'lock_expired' });
  }
  return failed;
}

// Only the worker holding the current claim may change a running job.
const owned = (job) => ({ _id: job._id, status: 'running', lockId: job.lockId });

/** Marks a claimed job done. False when the claim was lost (someone else took it over). */
export async function complete(job, { now = new Date() } = {}) {
  const res = await Job.updateOne(owned(job), {
    $set: { status: 'done', finishedAt: now, lockedUntil: null, lockId: null },
    $unset: { lastError: '' },
  });
  return res.modifiedCount === 1;
}

/**
 * Records a failed attempt of a claimed job.
 * - retryable and attempts left: back to `queued`, runAt = now + 2^attempts * 10s
 * - otherwise: `failed`
 * - `deferMs`: not a failure of the job (for example the AI budget spacing said "not yet"): back to
 *   `queued` at now + deferMs and the attempt is given back.
 * Returns `{ outcome: 'queued' | 'failed' | 'lost', runAt? }`.
 */
export async function fail(job, code, { now = new Date(), retryable = true, deferMs } = {}) {
  const lastError = safeCode(code);
  if (deferMs !== undefined) {
    const runAt = new Date(now.getTime() + Math.max(0, deferMs));
    const res = await Job.updateOne(owned(job), {
      $set: { status: 'queued', runAt, lockedUntil: null, lockId: null, lastError },
      $inc: { attempts: -1 },
    });
    return res.modifiedCount === 1 ? { outcome: 'queued', runAt } : { outcome: 'lost' };
  }
  if (retryable && job.attempts < job.maxAttempts) {
    const runAt = new Date(now.getTime() + backoffMs(job.attempts));
    const res = await Job.updateOne(owned(job), {
      $set: { status: 'queued', runAt, lockedUntil: null, lockId: null, lastError },
    });
    return res.modifiedCount === 1 ? { outcome: 'queued', runAt } : { outcome: 'lost' };
  }
  const res = await Job.updateOne(owned(job), {
    $set: { status: 'failed', finishedAt: now, lockedUntil: null, lockId: null, lastError },
  });
  return res.modifiedCount === 1 ? { outcome: 'failed' } : { outcome: 'lost' };
}
