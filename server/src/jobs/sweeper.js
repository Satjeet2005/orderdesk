import { env } from '../config/env.js';
import { Agency } from '../models/Agency.js';
import { Lead } from '../models/Lead.js';
import { aiAvailability } from '../services/ai/aiGate.js';
import { markAi } from '../services/ai/triageService.js';
import { enqueue } from './queue.js';

// Safety net for triage: a lead whose triage job was never created (crash between saving the lead
// and enqueuing) or was lost stays `ai.status: 'pending'`. This finds them and enqueues a job.
// The dedupeKey makes it harmless to run often: a lead with a live job is not queued twice.
//
// This is a SYSTEM task, not a user request, so it reads across tenants on purpose and therefore
// does not use services/tenancy.js. It reads ids only, never contact data or message text, and the
// job it creates carries the lead's own agencyId.

export const triageDedupeKey = (leadId) => `triage:${leadId}`;

// Leads that arrive through an open door (the public form, the webhook) are triaged as 'public';
// everything a signed-in person does is 'auth' (see AI_DEMO_RESERVE in the budget).
export const PUBLIC_SOURCES = new Set(['web_form', 'meta_ads_sim']);
export const originFor = (source) => (PUBLIC_SOURCES.has(source) ? 'public' : 'auth');

/** Queues triage for one lead (used right after intake, by Re-run, and by the sweeper). */
export function enqueueTriage({ leadId, agencyId, runAt, origin = 'public' }) {
  return enqueue({
    type: 'triage_lead',
    payload: { leadId: String(leadId), origin },
    agencyId,
    runAt,
    dedupeKey: triageDedupeKey(leadId),
  });
}

/**
 * @param {object} [opts]
 * @param {Date} [opts.now]
 * @param {number} [opts.olderThanMs]  leave fresh leads alone: their own job is probably about to run
 * @param {number} [opts.limit]        look at most this many pending leads per sweep (oldest first)
 * @param {number} [opts.maxEnqueue]   queue at most this many jobs per sweep, so a backlog is drained
 *                                     gently instead of in one burst
 *
 * Obeys the same gate as intake: with no API key nothing is queued; a lead of an agency that may not
 * use AI (free tier, not demo or sandbox) is marked skipped instead, so it leaves the pending set.
 */
export async function sweepPendingLeads({
  now = new Date(),
  olderThanMs = 2 * 60_000,
  limit = 50,
  maxEnqueue = 20,
  config = env,
} = {}) {
  const none = { found: 0, enqueued: 0, skipped: 0 };
  if (!config.GEMINI_API_KEY) return none;
  const leads = await Lead.find({
    'ai.status': 'pending',
    createdAt: { $lte: new Date(now.getTime() - olderThanMs) },
  })
    .sort({ createdAt: 1, _id: 1 })
    .limit(limit)
    .select({ _id: 1, agencyId: 1, source: 1 })
    .lean();
  const agencies = new Map(
    (
      await Agency.find({ _id: { $in: [...new Set(leads.map((l) => String(l.agencyId)))] } })
        .select('isSandbox isDemo')
        .lean()
    ).map((a) => [String(a._id), a]),
  );
  const result = { found: leads.length, enqueued: 0, skipped: 0 };
  for (const lead of leads) {
    const gate = aiAvailability(agencies.get(String(lead.agencyId)), config);
    if (!gate.ok) {
      if (await markAi(lead, 'skipped', gate.code, now)) result.skipped += 1;
      continue;
    }
    if (result.enqueued >= maxEnqueue) continue;
    const { created } = await enqueueTriage({
      leadId: lead._id,
      agencyId: lead.agencyId,
      origin: originFor(lead.source),
      runAt: now,
    });
    if (created) result.enqueued += 1;
  }
  return result;
}
