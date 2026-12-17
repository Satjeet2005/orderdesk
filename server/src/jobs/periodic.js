import { sweepPendingLeads } from './sweeper.js';

/**
 * The worker's periodic tasks. The pending-lead sweeper is registered only when something can
 * triage the leads it queues, or those jobs would just fail with no_handler.
 */
export function buildPeriodic(handlers) {
  return handlers.triage_lead
    ? [{ name: 'sweep_pending_leads', everyMs: 60_000, run: (now) => sweepPendingLeads({ now }) }]
    : [];
}
