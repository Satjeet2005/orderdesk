import { emitLeadUpdated } from '../sockets/events.js';
import { Lead } from '../models/Lead.js';
import { AppError } from '../utils/AppError.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { leadNotFound, markFirstResponse, getLeadDetail } from './leadService.js';
import { createStateMachine } from './stateMachine.js';
import { LEAD_TRANSITIONS } from './leadTransitions.js';
import { tenantFilter } from './tenancy.js';

export { LEAD_TRANSITIONS };

// First response (PRD 9.6): the first move out of `new` to anything except `lost`. Closing a lead
// as lost is not a response. Set by the same once-only update a call log uses.
async function afterMove({ from, to, updated }) {
  if (from !== 'new' || to === 'lost') return;
  const entry = updated.statusHistory.at(-1);
  await markFirstResponse(
    { _id: updated._id, agencyId: updated.agencyId, businessId: updated.businessId },
    entry.at,
  );
}

const machine = createStateMachine({
  table: LEAD_TRANSITIONS,
  model: Lead,
  notFound: leadNotFound,
  toDto: (doc) => doc, // the service shapes responses (it needs the user and the people map)
  afterMove,
});

/**
 * Moves a lead. `expectedVersion` is required: a stale one is 409 CONFLICT carrying the CURRENT
 * lead, so the UI can show "someone else changed this" and refresh.
 * `lost` needs a reason (kept on the history entry); `won` may carry a value in paise.
 */
export async function transitionLead(user, id, { to, expectedVersion, lostReason, wonValuePaise }) {
  // Scope first (404), then capability (403), as everywhere else.
  const found = await Lead.exists(tenantFilter(user, { _id: id }));
  if (!found) throw leadNotFound();
  assertCapability(user, 'leads:work');

  if (expectedVersion === undefined) {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', [
      { path: 'body.expectedVersion', message: 'expectedVersion is required' },
    ]);
  }
  if (to === 'lost' && !lostReason) {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', [
      { path: 'body.lostReason', message: 'A lost lead needs a reason' },
    ]);
  }

  const set = {};
  const historyExtra = {};
  if (to === 'lost') historyExtra.lostReason = lostReason;
  if (to === 'won' && wonValuePaise !== undefined) {
    set.wonValuePaise = wonValuePaise;
    historyExtra.wonValuePaise = wonValuePaise;
  }

  try {
    await machine.transition({
      id,
      to,
      actor: user,
      scope: tenantFilter(user),
      expectedVersion,
      set,
      historyExtra,
    });
  } catch (err) {
    // The machine reports the raw current document; the API sends the same lead shape as GET.
    if (err instanceof AppError && err.code === 'CONFLICT' && err.details?._id) {
      err.details = await getLeadDetail(user, err.details);
    }
    throw err;
  }
  const moved = await Lead.findOne(tenantFilter(user, { _id: id })).lean();
  emitLeadUpdated(moved);
  return getLeadDetail(user, moved);
}
