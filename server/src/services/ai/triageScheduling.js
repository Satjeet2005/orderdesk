import { env } from '../../config/env.js';
import { Agency } from '../../models/Agency.js';
import { enqueueTriage, originFor } from '../../jobs/sweeper.js';
import { logger } from '../../utils/logger.js';
import { aiAvailability } from './aiGate.js';
import { markAi } from './triageService.js';

/**
 * Right after a lead is saved: queue its triage, or say clearly why not (skipped, with a code).
 * Never throws and never delays saving: a failure here leaves the lead pending and the sweeper
 * picks it up. Logs a code, never lead data.
 */
export async function scheduleTriage(lead, { config = env, now = new Date() } = {}) {
  try {
    const agency = await Agency.findById(lead.agencyId).select('isSandbox isDemo').lean();
    const gate = aiAvailability(agency, config);
    if (!gate.ok) {
      await markAi(lead, 'skipped', gate.code, now);
      return { scheduled: false, code: gate.code };
    }
    await enqueueTriage({
      leadId: lead._id,
      agencyId: lead.agencyId,
      origin: originFor(lead.source),
      runAt: now,
    });
    return { scheduled: true };
  } catch (err) {
    logger.error({ errName: err?.name }, 'Could not schedule triage');
    return { scheduled: false, code: 'schedule_failed' };
  }
}
