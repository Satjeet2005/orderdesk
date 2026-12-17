import mongoose from 'mongoose';

const { ObjectId, Mixed } = mongoose.Schema.Types;

export const JOB_TYPES = ['triage_lead', 'generate_report', 'purge_sandbox', 'demo_reset'];
export const JOB_STATUSES = ['queued', 'running', 'done', 'failed'];
// While a job is in one of these states its dedupeKey is taken; a finished job frees the key.
export const ACTIVE_JOB_STATUSES = ['queued', 'running'];
export const FINISHED_JOB_TTL_SECONDS = 7 * 24 * 60 * 60;

// The job queue lives in MongoDB (PRD 13.5, why not Redis: docs/engineering-notes.md).
// `payload` carries ids only, never personal data, and `lastError` is a short code, never a message.
const jobSchema = new mongoose.Schema(
  {
    type: { type: String, enum: JOB_TYPES, required: true },
    payload: { type: Mixed, default: () => ({}) },
    agencyId: { type: ObjectId },
    status: { type: String, enum: JOB_STATUSES, default: 'queued', required: true },
    runAt: { type: Date, required: true, default: () => new Date() },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 4, min: 1 },
    lockedUntil: { type: Date, default: null },
    // Random per claim: only the worker that holds the current claim may finish or fail the job.
    lockId: { type: String, default: null },
    lastError: { type: String, maxlength: 40 },
    // "Do this once": a second enqueue with the same key while the job is active is a no-op.
    dedupeKey: { type: String, maxlength: 120 },
    finishedAt: { type: Date },
  },
  { timestamps: true, minimize: false },
);

// The claim query: queued jobs due now, ordered by runAt.
jobSchema.index({ status: 1, runAt: 1 });
// Idempotent enqueue. Partial, so only active jobs hold a key and a finished one can be re-queued.
jobSchema.index(
  { dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $exists: true }, status: { $in: ACTIVE_JOB_STATUSES } },
  },
);
// Finished jobs (done or failed) disappear after seven days.
jobSchema.index({ finishedAt: 1 }, { expireAfterSeconds: FINISHED_JOB_TTL_SECONDS });

export const Job = mongoose.model('Job', jobSchema);
