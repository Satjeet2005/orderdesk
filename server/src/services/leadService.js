import mongoose from 'mongoose';
import { Lead, MAX_ACTIVITY, MAX_NOTES } from '../models/Lead.js';
import { LeadTombstone } from '../models/LeadTombstone.js';
import { Job } from '../models/Job.js';
import { Reply } from '../models/Reply.js';
import { triageDedupeKey } from '../jobs/sweeper.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { normalizePhone } from '../utils/phone.js';
import { buildMeta, skipFor } from '../utils/pagination.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { NOTE_DELETE_WINDOW_MS, toLeadDto, toLeadSummaryDto } from './dto.js';
import { createLead } from './leadIntake.js';
import { emitLeadUpdated } from '../sockets/events.js';
import { allowedTransitions } from './leadTransitions.js';
import { resolveBusiness, tenantFilter } from './tenancy.js';

// Same body for a lead that does not exist and one in another tenant.
export const leadNotFound = () => new AppError('NOT_FOUND', 'Lead not found');

const validation = (path, message) =>
  new AppError('VALIDATION_ERROR', 'Request validation failed', [{ path, message }]);

// ---- scope helpers ----------------------------------------------------------------------------
// Flat routes: the lead must be inside the caller's scope (agency for admins, plus business for
// business users). Anything else is the same 404 as a missing lead; the capability comes after.
export const loadLead = async (user, id) => {
  const lead = await Lead.findOne(tenantFilter(user, { _id: id })).lean();
  if (!lead) throw leadNotFound();
  return lead;
};
export const leadScope = (user, id) => tenantFilter(user, { _id: id });

async function peopleFor(lead) {
  const ids = new Set();
  const add = (v) => v && ids.add(String(v));
  add(lead.assignedTo);
  lead.notes?.forEach((n) => add(n.by));
  lead.statusHistory?.forEach((h) => add(h.by));
  lead.activity?.forEach((a) => add(a.by));
  if (ids.size === 0) return {};
  const users = await User.find({ _id: { $in: [...ids] }, agencyId: lead.agencyId })
    .select('name')
    .lean();
  return Object.fromEntries(users.map((u) => [String(u._id), u.name]));
}

// What this caller may do with the lead next, from the server's own table: the client renders it
// and never carries a copy of the table.
const withMoves = (dto, user) => ({
  ...dto,
  allowedTransitions: allowedTransitions(dto.status, user.role),
});

/** The lead was just changed in the database: tell the rooms, then return the detail. */
async function announced(user, lead, now = new Date()) {
  emitLeadUpdated(lead);
  return detail(user, lead, now);
}

async function detail(user, lead, now = new Date()) {
  return withMoves(toLeadDto(lead, { user, people: await peopleFor(lead), now }), user);
}
export const getLeadDetail = detail;

// An assignee must be an ACTIVE user of the lead's own business. A nonexistent user, a user of
// another business and an inactive one all give the same answer.
async function assertAssignable(lead, assigneeId) {
  const ok = await User.exists({
    _id: assigneeId,
    agencyId: lead.agencyId,
    businessId: lead.businessId,
    isActive: true,
  });
  if (!ok) throw validation('body.assignedTo', 'Choose an active member of this business');
}

// ---- first response (PRD 9.6) -----------------------------------------------------------------
/**
 * Sets firstResponseAt once. The filter on `firstResponseAt: null` makes it atomic: of any number
 * of concurrent callers exactly one matches. Returns true for the caller that set it.
 */
export async function markFirstResponse(scope, at) {
  const res = await Lead.updateOne(
    { ...scope, firstResponseAt: null },
    { $set: { firstResponseAt: at } },
  );
  return res.modifiedCount === 1;
}

// ---- list -------------------------------------------------------------------------------------
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Name, email and message by escaped substring. If the text looks like a phone number, also the
// digits against the stored E.164 (so "98765 43210", "+91-98765-43210" and "098765 43210" agree).
function searchClauses(q) {
  const re = new RegExp(escapeRegex(q), 'i');
  const clauses = [{ 'contact.name': re }, { 'contact.email': re }, { message: re }];
  if (/^[\d\s+()\-.]+$/.test(q)) {
    let digits = q.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length >= 2) clauses.push({ 'contact.phone': new RegExp(digits) }); // digits only: safe
  }
  return clauses;
}

export const SORTS = {
  // Highest score first (leads without a score last), newest within a score.
  hot: { 'ai.score': -1, createdAt: -1, _id: -1 },
  newest: { createdAt: -1, _id: -1 },
  // Unanswered leads first, oldest first; answered ones follow.
  oldest_awaiting: { firstResponseAt: 1, createdAt: 1, _id: 1 },
};

const inList = (values) => (values.length === 1 ? values[0] : { $in: values });

export async function listLeads(user, businessId, query) {
  const business = await resolveBusiness(user, businessId);
  assertCapability(user, 'leads:work');

  // The tenant filter is built first; every optional condition is added after and cannot replace it.
  const filter = { agencyId: user.agencyId, businessId: business._id };
  const and = [];
  if (query.status) filter.status = inList(query.status);
  if (query.urgency) filter['ai.urgency'] = inList(query.urgency);
  if (query.source) filter.source = inList(query.source);
  if (query.language) filter.language = inList(query.language);
  if (query.assignedTo === 'unassigned') filter.assignedTo = null;
  else if (query.assignedTo) filter.assignedTo = new mongoose.Types.ObjectId(query.assignedTo);
  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from && { $gte: query.from }),
      ...(query.to && { $lt: query.to }),
    };
  }
  if (query.spam === 'hide') filter.isSpam = false;
  else if (query.spam === 'only') filter.isSpam = true;
  if (query.duplicate) filter.duplicateOf = { $ne: null };
  if (query.awaiting) {
    filter.status = 'new';
    filter.firstResponseAt = null;
  }
  if (query.q) and.push({ $or: searchClauses(query.q) });
  if (and.length) filter.$and = and;

  const [items, total] = await Promise.all([
    Lead.find(filter).sort(SORTS[query.sort]).skip(skipFor(query)).limit(query.limit).lean(),
    Lead.countDocuments(filter),
  ]);
  return {
    data: items.map((l) => withMoves(toLeadSummaryDto(l), user)),
    meta: buildMeta({ page: query.page, limit: query.limit, total }),
  };
}

// ---- team (for assigning) ---------------------------------------------------------------------
/**
 * The people a lead of this business can be assigned to: its active users, names and roles only.
 * Needed by everyone who works leads (staff included), which the user-management list is not.
 */
export async function listTeam(user, businessId) {
  const business = await resolveBusiness(user, businessId);
  assertCapability(user, 'leads:work');
  const users = await User.find({
    agencyId: user.agencyId,
    businessId: business._id,
    isActive: true,
  })
    .select('name role')
    .sort({ name: 1, _id: 1 })
    .lean();
  return { data: users.map((u) => ({ id: String(u._id), name: u.name, role: u.role })) };
}

// ---- today ------------------------------------------------------------------------------------
const TODAY_LIMIT = 100;

/**
 * Awaiting first reply: status new, not spam, no firstResponseAt; oldest first, with its age.
 * Follow-ups due: nextFollowUpAt <= now and status not won/lost; soonest first.
 */
export async function todayQueue(user, businessId, now = new Date()) {
  const business = await resolveBusiness(user, businessId);
  assertCapability(user, 'leads:work');
  const base = { agencyId: user.agencyId, businessId: business._id };

  const awaitingFilter = { ...base, status: 'new', isSpam: false, firstResponseAt: null };
  const dueFilter = {
    ...base,
    nextFollowUpAt: { $ne: null, $lte: now },
    status: { $nin: ['won', 'lost'] },
  };
  const [awaiting, awaitingTotal, due, dueTotal] = await Promise.all([
    Lead.find(awaitingFilter).sort({ createdAt: 1, _id: 1 }).limit(TODAY_LIMIT).lean(),
    Lead.countDocuments(awaitingFilter),
    Lead.find(dueFilter).sort({ nextFollowUpAt: 1, _id: 1 }).limit(TODAY_LIMIT).lean(),
    Lead.countDocuments(dueFilter),
  ]);
  return {
    asOf: now,
    awaitingReply: {
      total: awaitingTotal,
      data: awaiting.map((l) => ({
        ...withMoves(toLeadSummaryDto(l), user),
        awaitingForMs: now.getTime() - new Date(l.createdAt).getTime(),
      })),
    },
    followUpsDue: { total: dueTotal, data: due.map((l) => withMoves(toLeadSummaryDto(l), user)) },
  };
}

// ---- create (manual) --------------------------------------------------------------------------
export async function createManualLead(user, businessId, input) {
  const business = await resolveBusiness(user, businessId);
  assertCapability(user, 'leads:work');
  if (business.isArchived) throw new AppError('CONFLICT', 'This business is archived');

  // A manual lead is typed by a person: unlike a public submission it must be reachable.
  if (!normalizePhone(input.contact.phone) && !input.contact.email) {
    throw validation('body.contact.phone', 'Enter a valid phone number or an email address');
  }
  if (input.assignedTo) {
    await assertAssignable(
      { agencyId: business.agencyId, businessId: business._id },
      input.assignedTo,
    );
  }

  const { lead, created } = await createLead({
    scope: { agencyId: business.agencyId, businessId: business._id },
    source: 'manual',
    externalId: input.idempotencyKey,
    manualChannel: input.channel,
    contact: input.contact,
    message: input.message,
    formAnswers: { budget: input.budget, timeline: input.timeline },
    createdBy: user.id,
    assignedTo: input.assignedTo ?? null,
  });
  return { created, lead: await detail(user, lead.toObject()) };
}

// ---- read / update ----------------------------------------------------------------------------
export async function getLead(user, id) {
  const lead = await loadLead(user, id);
  assertCapability(user, 'leads:work');
  return detail(user, lead);
}

export async function updateLead(user, id, patch) {
  const lead = await loadLead(user, id);
  assertCapability(user, 'leads:work');

  const now = new Date();
  const $set = {};
  const $unset = {};
  const events = [];

  if ('assignedTo' in patch) {
    const next = patch.assignedTo ?? null;
    if (next) await assertAssignable(lead, next);
    if (String(next ?? '') !== String(lead.assignedTo ?? '')) {
      $set.assignedTo = next;
      events.push(next ? 'assigned' : 'unassigned');
    }
  }
  if ('tags' in patch) $set.tags = patch.tags;
  if ('nextFollowUpAt' in patch) {
    const next = patch.nextFollowUpAt ?? null;
    const prev = lead.nextFollowUpAt ? new Date(lead.nextFollowUpAt).getTime() : null;
    if ((next ? next.getTime() : null) !== prev) {
      $set.nextFollowUpAt = next;
      events.push(next ? 'follow_up_set' : 'follow_up_cleared');
    }
  }
  if (patch.isSpam !== undefined && patch.isSpam !== lead.isSpam) {
    $set.isSpam = patch.isSpam;
    if (patch.isSpam) $set.spamReason = 'manual';
    else $unset.spamReason = '';
    events.push(patch.isSpam ? 'spam_flagged' : 'spam_cleared');
  }

  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  if (events.length) {
    update.$push = {
      activity: {
        $each: events.map((type) => ({ type, at: now, by: user.id })),
        $slice: -MAX_ACTIVITY,
      },
    };
  }
  if (Object.keys(update).length) {
    await Lead.updateOne(leadScope(user, lead._id), update);
    return announced(user, await Lead.findOne(leadScope(user, lead._id)).lean());
  }
  return detail(user, await Lead.findOne(leadScope(user, lead._id)).lean());
}

// ---- notes and calls --------------------------------------------------------------------------
/**
 * Appends a note or a call log. The 200 cap is part of the update filter ("no note at index
 * 199"), so it holds under any amount of concurrency. A call also sets firstResponseAt (once).
 */
export async function addNote(user, id, { type, text }) {
  const lead = await loadLead(user, id);
  assertCapability(user, 'leads:work');

  const at = new Date();
  const note = {
    _id: new mongoose.Types.ObjectId(),
    type,
    text,
    by: new mongoose.Types.ObjectId(user.id),
    at,
  };
  // The cap is part of the filter ("no note at index 199"), so it holds under any concurrency.
  const filter = { ...leadScope(user, lead._id), [`notes.${MAX_NOTES - 1}`]: { $exists: false } };

  // A call appends the note AND sets firstResponseAt in ONE atomic pipeline update: `$ifNull`
  // keeps an existing value, so the first call (or move out of new) wins and nothing can be
  // half-written. `$literal` stops a note text starting with "$" being read as a field path.
  const update =
    type === 'call'
      ? [
          {
            $set: {
              notes: { $concatArrays: [{ $ifNull: ['$notes', []] }, [{ $literal: note }]] },
              firstResponseAt: { $ifNull: ['$firstResponseAt', { $literal: at }] },
            },
          },
        ]
      : { $push: { notes: note } };

  // Mongoose 9 refuses an update pipeline unless it is opted in per call.
  const res = await Lead.updateOne(filter, update, { updatePipeline: type === 'call' });
  if (res.matchedCount === 0) {
    // The lead was found a moment ago, so a miss means it is full (or was erased meanwhile).
    if (!(await Lead.exists(leadScope(user, lead._id)))) throw leadNotFound();
    throw new AppError(
      'NOTE_LIMIT_REACHED',
      `A lead can hold at most ${MAX_NOTES} notes and calls`,
    );
  }
  return announced(user, await Lead.findOne(leadScope(user, lead._id)).lean());
}

/** Author only, within 10 minutes (inclusive). Recorded in the activity list. */
export async function deleteNote(user, id, noteId, now = new Date()) {
  const lead = await loadLead(user, id);
  assertCapability(user, 'leads:work');

  const note = lead.notes.find((n) => String(n._id) === String(noteId));
  if (!note) throw new AppError('NOT_FOUND', 'Note not found');
  const forbidden = () =>
    new AppError('FORBIDDEN', 'Only the author can delete a note, within 10 minutes of writing it');
  if (String(note.by) !== String(user.id)) throw forbidden();

  const oldest = new Date(now.getTime() - NOTE_DELETE_WINDOW_MS);
  // The author and the time window are checked again inside the atomic update.
  const res = await Lead.updateOne(
    {
      ...leadScope(user, lead._id),
      notes: {
        $elemMatch: {
          _id: note._id,
          by: new mongoose.Types.ObjectId(user.id),
          at: { $gte: oldest },
        },
      },
    },
    {
      $pull: { notes: { _id: note._id } },
      $push: {
        activity: {
          $each: [{ type: 'note_deleted', at: now, by: user.id }],
          $slice: -MAX_ACTIVITY,
        },
      },
    },
  );
  if (res.modifiedCount === 0) throw forbidden();
  return announced(user, await Lead.findOne(leadScope(user, lead._id)).lean(), now);
}

// ---- erasure (PRD 9.7) ------------------------------------------------------------------------
// Hard delete, then a tombstone with no personal data. The lead's replies (their text holds personal
// data) and its queued triage job go with it. Erasure must not fail because of the tombstone, so
// the delete comes first.
export async function deleteLead(user, id) {
  const lead = await loadLead(user, id);
  assertCapability(user, 'leads:delete');

  const deleted = await Lead.findOneAndDelete(leadScope(user, lead._id)).lean();
  if (!deleted) throw leadNotFound(); // erased by someone else a moment ago
  await Reply.deleteMany({ leadId: deleted._id, agencyId: deleted.agencyId });
  await Job.deleteMany({ dedupeKey: triageDedupeKey(deleted._id), agencyId: deleted.agencyId });
  await LeadTombstone.create({
    agencyId: deleted.agencyId,
    businessId: deleted.businessId,
    source: deleted.source,
    createdAtOriginal: deleted.createdAt,
    deletedAt: new Date(),
    deletedBy: user.id,
    reason: 'user_erasure',
  });
  return { ok: true };
}
