import { env } from '../../config/env.js';
import { Agency } from '../../models/Agency.js';
import { Lead } from '../../models/Lead.js';
import { enqueueTriage } from '../../jobs/sweeper.js';
import { assertCapability } from '../../middleware/requireCapability.js';
import { AppError } from '../../utils/AppError.js';
import { getLead, leadScope, loadLead } from '../leadService.js';
import { aiAvailability } from './aiGate.js';

const GATE_ERROR = {
  not_configured: () => new AppError('AI_NOT_CONFIGURED', 'AI analysis is not configured'),
  ai_not_enabled: () =>
    new AppError('AI_NOT_ENABLED', 'AI analysis is not enabled for this account'),
};

/**
 * Re-run triage (owner or admin): puts the lead back to pending and queues a job. This is a
 * signed-in action, so the job is 'auth' and may use the calls kept in reserve (AI_DEMO_RESERVE).
 * A lead that already has a live job is simply returned: one job at most.
 */
export async function rerunTriage(user, id, { config = env, now = new Date() } = {}) {
  const lead = await loadLead(user, id); // 404 first, identical for missing and other tenants
  assertCapability(user, 'leads:triage');
  const agency = await Agency.findById(lead.agencyId).select('isSandbox isDemo').lean();
  const gate = aiAvailability(agency, config);
  if (!gate.ok) throw GATE_ERROR[gate.code]();

  await Lead.updateOne(
    { ...leadScope(user, lead._id), 'ai.status': { $in: ['done', 'failed', 'skipped'] } },
    { $set: { 'ai.status': 'pending', 'ai.at': now }, $unset: { 'ai.error': '' } },
  );
  await enqueueTriage({ leadId: lead._id, agencyId: lead.agencyId, origin: 'auth', runAt: now });
  return getLead(user, id);
}
