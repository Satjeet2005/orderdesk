import { env } from '../../config/env.js';
import { AiUsage } from '../../models/AiUsage.js';

// The AI budget (PRD 11.1 rule 5). Every model call reserves a slot here BEFORE it is made.
// A reservation is ONE conditional upsert: the limit is part of the filter, so any number of
// parallel callers, in any number of processes, can never reserve more than the limit.

const DUP = 11000;

/** The calendar day of `date` in TZ_APP, as YYYY-MM-DD. */
export function dayKey(date = new Date(), timeZone = env.TZ_APP) {
  // The en-CA locale formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Google resets the free-tier daily quota at midnight Pacific time and counts it per project, so the
 * deployment-wide counter follows THAT day. Per-agency budgets stay on the app's own day (TZ_APP).
 */
export const GLOBAL_QUOTA_TZ = 'America/Los_Angeles';

/** Daily call limit for an agency: sandbox agencies get the lower one. */
export const agencyLimit = ({ isSandbox }, config = env) =>
  isSandbox ? config.AI_DAILY_CALLS_SANDBOX_AGENCY : config.AI_DAILY_CALLS_PER_AGENCY;

/**
 * Takes one call from the agency's daily allowance. `{ ok: true, calls }` or `{ ok: false }`.
 * Duplicate-key from the upsert has two meanings: "the day's document exists and is full" (over
 * budget) or "two first calls raced to create it" (just retry), so the document is re-read.
 */
async function takeAgencySlot(agencyId, day, limit) {
  if (limit <= 0) return { ok: false };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const doc = await AiUsage.findOneAndUpdate(
        { agencyId, day, calls: { $lt: limit } },
        { $inc: { calls: 1 } },
        { upsert: true, returnDocument: 'after', lean: true },
      );
      return { ok: true, calls: doc.calls };
    } catch (err) {
      if (err?.code !== DUP) throw err;
      const current = await AiUsage.findOne({ agencyId, day }).lean();
      if (current && current.calls >= limit) return { ok: false };
    }
  }
  return { ok: false };
}

/**
 * Takes one call from the deployment-wide allowance, and only if `minIntervalMs` has passed since
 * the last call anyone made. Same trick: the conditions are in the filter of one upsert.
 * Returns `{ ok: true }`, or `{ ok: false, reason: 'global_cap' | 'too_soon', retryAfterMs? }`.
 */
async function takeGlobalSlot(day, now, cap, minIntervalMs) {
  if (cap <= 0) return { ok: false, reason: 'global_cap' };
  const earliest = new Date(now.getTime() - minIntervalMs);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await AiUsage.findOneAndUpdate(
        {
          agencyId: null,
          day,
          calls: { $lt: cap },
          $or: [{ lastCallAt: { $exists: false } }, { lastCallAt: { $lte: earliest } }],
        },
        { $inc: { calls: 1 }, $set: { lastCallAt: now } },
        { upsert: true, lean: true },
      );
      return { ok: true };
    } catch (err) {
      if (err?.code !== DUP) throw err;
      const current = await AiUsage.findOne({ agencyId: null, day }).lean();
      if (!current) continue; // lost a creation race to a call that has since been undone: retry
      if (current.calls >= cap) return { ok: false, reason: 'global_cap' };
      if (current.lastCallAt && current.lastCallAt > earliest) {
        const retryAfterMs = Math.max(
          1,
          current.lastCallAt.getTime() + minIntervalMs - now.getTime(),
        );
        return { ok: false, reason: 'too_soon', retryAfterMs };
      }
    }
  }
  return { ok: false, reason: 'too_soon', retryAfterMs: minIntervalMs };
}

/**
 * Reserves one model call for an agency. Call before every request to the model.
 * `origin`: 'auth' (default: a signed-in person acted) or 'public' (automatic triage of a public lead), see AI_DEMO_RESERVE.
 * @returns {Promise<{ ok: true, day: string, globalDay: string } | { ok: false, reason: 'agency_cap' | 'global_cap' | 'too_soon', retryAfterMs?: number }>}
 *   `agency_cap` and `global_cap` mean "no more today" (the job fails with `budget_exhausted`);
 *   `too_soon` means "try again in retryAfterMs" (the job is deferred, it is not a failure).
 */
export async function reserveCall(
  { agencyId, isSandbox = false, origin = 'auth' },
  { now = new Date(), config = env } = {},
) {
  const day = dayKey(now, config.TZ_APP);
  const globalDay = dayKey(now, GLOBAL_QUOTA_TZ);
  // 'public' = triage of a lead that came in through the open form or webhook: it may use only
  // (limit - reserve) calls. 'auth' = a signed-in person pressed Re-run or Draft: the full limit.
  const limit = agencyLimit({ isSandbox }, config);
  const allowed = origin === 'public' ? Math.max(0, limit - config.AI_DEMO_RESERVE) : limit;
  const agency = await takeAgencySlot(agencyId, day, allowed);
  if (!agency.ok) return { ok: false, reason: 'agency_cap' };
  const global = await takeGlobalSlot(
    globalDay,
    now,
    config.AI_DAILY_CALLS_GLOBAL,
    config.AI_MIN_INTERVAL_MS,
  );
  if (!global.ok) {
    await releaseAgencySlot(agencyId, day); // the agency did nothing wrong: give its slot back
    return global;
  }
  return { ok: true, day, globalDay };
}

async function releaseAgencySlot(agencyId, day) {
  await AiUsage.updateOne({ agencyId, day, calls: { $gt: 0 } }, { $inc: { calls: -1 } });
}

/** Gives a reservation back when the model was never actually called. */
export async function releaseCall({ agencyId, day, globalDay = day }) {
  await releaseAgencySlot(agencyId, day);
  await AiUsage.updateOne(
    { agencyId: null, day: globalDay, calls: { $gt: 0 } },
    { $inc: { calls: -1 } },
  );
}

/** Adds the tokens a finished call used, for the agency and for the deployment. */
export async function recordTokens({
  agencyId,
  day,
  globalDay = day,
  inputTokens = 0,
  outputTokens = 0,
}) {
  const safe = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
  const inc = { inputTokens: safe(inputTokens), outputTokens: safe(outputTokens) };
  if (inc.inputTokens === 0 && inc.outputTokens === 0) return;
  await AiUsage.updateOne({ agencyId, day }, { $inc: inc });
  await AiUsage.updateOne({ agencyId: null, day: globalDay }, { $inc: inc });
}

/** What an agency has used today, for the UI and for tests. */
export async function usageToday(
  { agencyId, isSandbox = false },
  { now = new Date(), config = env } = {},
) {
  const day = dayKey(now, config.TZ_APP);
  const doc = await AiUsage.findOne({ agencyId, day }).lean();
  return { day, calls: doc?.calls ?? 0, limit: agencyLimit({ isSandbox }, config) };
}
