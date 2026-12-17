import { Lead } from '../models/Lead.js';
import { enqueue } from './queue.js';

// Safety net for triage: a lead whose triage job was never created (crash between saving the lead
// and enqueuing) or was lost stays `ai.status: 'pending'`. This finds them and enqueues a job.
// The dedupeKey makes it harmless to run often: a lead with a live job is not queued twice.
//
// This is a SYSTEM task, not a user request, so it reads across tenants on purpose and therefore
// does not use services/tenancy.js. It reads ids only, never contact data or message text, and the
// job it creates carries the lead's own agencyId.

export const triageDedupeKey = (leadId) => `triage:${leadId}`;

/** Queues triage for one lead (used right after intake, and by the sweeper). */
export function enqueueTriage({ leadId, agencyId, runAt }) {
  return enqueue({
    type: 'triage_lead',
    payload: { leadId: String(leadId) },
    agencyId,
    runAt,
    dedupeKey: triageDedupeKey(leadId),
  });
}

/**
 * @param {object} [opts]
 * @param {Date} [opts.now]
 * @param {number} [opts.olderThanMs]  leave fresh leads alone: their own job is probably about to run
 * @param {number} [opts.limit]        at most this many per sweep (oldest first)
 */
export async function sweepPendingLeads({
  now = new Date(),
  olderThanMs = 2 * 60_000,
  limit = 50,
} = {}) {
  const leads = await Lead.find({
    'ai.status': 'pending',
    createdAt: { $lte: new Date(now.getTime() - olderThanMs) },
  })
    .sort({ createdAt: 1, _id: 1 })
    .limit(limit)
    .select({ _id: 1, agencyId: 1 })
    .lean();
  let enqueued = 0;
  for (const lead of leads) {
    const { created } = await enqueueTriage({ leadId: lead._id, agencyId: lead.agencyId });
    if (created) enqueued += 1;
  }
  return { found: leads.length, enqueued };
}
