import { env } from '../config/env.js';
import { Agency } from '../models/Agency.js';
import { Business } from '../models/Business.js';
import { Lead } from '../models/Lead.js';
import { MAX_REPLIES_PER_LEAD, Reply } from '../models/Reply.js';
import { User } from '../models/User.js';
import { assertCapability } from '../middleware/requireCapability.js';
import { AppError } from '../utils/AppError.js';
import { replyLink } from '../utils/deepLinks.js';
import { aiAvailability } from './ai/aiGate.js';
import { generateReplyDraft } from './ai/replyDraft.js';
import { leadScope, loadLead, markFirstResponse } from './leadService.js';
import { emitLeadUpdated } from '../sockets/events.js';
import { tenantFilter } from './tenancy.js';

const replyNotFound = () => new AppError('NOT_FOUND', 'Reply not found');
const notEditable = () =>
  new AppError('REPLY_NOT_EDITABLE', 'Only a draft can be changed, this reply was already sent');
const GATE_ERROR = {
  not_configured: () => new AppError('AI_NOT_CONFIGURED', 'AI drafting is not configured'),
  ai_not_enabled: () =>
    new AppError('AI_NOT_ENABLED', 'AI drafting is not enabled for this account'),
};

const id = (v) => (v ? String(v) : null);

/** What the client gets. `link` is built here, from the stored contact, never by the client. */
export function toReplyDto(reply, { lead, business }) {
  const text = reply.finalText ?? reply.draftText;
  return {
    id: String(reply._id),
    leadId: String(reply.leadId),
    channel: reply.channel,
    language: reply.language ?? null,
    text,
    draftText: reply.draftText,
    finalText: reply.finalText ?? null,
    origin: reply.origin,
    status: reply.status,
    openedAt: reply.openedAt ?? null,
    sentAt: reply.sentAt ?? null,
    createdBy: id(reply.createdBy),
    sentBy: id(reply.sentBy),
    model: reply.model ?? null,
    promptVersion: reply.promptVersion ?? null,
    guardrailFlags: reply.guardrailFlags ?? [],
    link: replyLink({
      channel: reply.channel,
      contact: lead.contact,
      text,
      subject: business?.name ? `Your enquiry to ${business.name}` : '',
    }),
    createdAt: reply.createdAt,
  };
}

const businessOf = (lead) =>
  Business.findOne({ _id: lead.businessId, agencyId: lead.agencyId }).select('name').lean();

async function loadReply(user, replyId) {
  const reply = await Reply.findOne(tenantFilter(user, { _id: replyId })).lean();
  if (!reply) throw replyNotFound();
  return reply;
}
const replyScope = (user, reply) => tenantFilter(user, { _id: reply._id });

async function present(user, reply) {
  const lead = await Lead.findOne(leadScope(user, reply.leadId)).lean();
  if (!lead) throw replyNotFound();
  return toReplyDto(reply, { lead, business: await businessOf(lead) });
}

export async function listReplies(user, leadId) {
  const lead = await loadLead(user, leadId);
  assertCapability(user, 'leads:work');
  const [replies, business] = await Promise.all([
    Reply.find({ leadId: lead._id, agencyId: lead.agencyId, businessId: lead.businessId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_REPLIES_PER_LEAD)
      .lean(),
    businessOf(lead),
  ]);
  return replies.map((r) => toReplyDto(r, { lead, business }));
}

/**
 * New reply for a lead. With `text` the person wrote it and no model is involved. Without it the
 * model drafts it (a signed-in action, so it may use the calls kept in reserve).
 */
export async function createReply(user, leadId, body, deps = {}) {
  const lead = await loadLead(user, leadId); // 404 first, identical for missing and other tenants
  assertCapability(user, 'leads:work');
  const config = deps.config ?? env;

  const business = await Business.findOne({ _id: lead.businessId, agencyId: lead.agencyId }).lean();
  if (!business) throw replyNotFound();
  if (
    (await Reply.countDocuments({ leadId: lead._id, agencyId: lead.agencyId })) >=
    MAX_REPLIES_PER_LEAD
  ) {
    throw new AppError('CONFLICT', `A lead can hold at most ${MAX_REPLIES_PER_LEAD} replies`);
  }

  let fields;
  if (body.text) {
    fields = { origin: 'manual', draftText: body.text, language: lead.language, flags: [] };
  } else {
    const agency = await Agency.findById(lead.agencyId).select('isSandbox isDemo').lean();
    const gate = aiAvailability(agency, config);
    if (!gate.ok) throw GATE_ERROR[gate.code]();
    const staff = await User.findOne({ _id: user.id, agencyId: lead.agencyId })
      .select('name')
      .lean();
    const draft = await generateReplyDraft(
      {
        lead,
        business,
        agency,
        channel: body.channel,
        instruction: body.instruction,
        staffName: staff?.name,
      },
      { config, llm: deps.llm, clock: deps.clock, sleep: deps.sleep },
    );
    fields = {
      origin: 'ai',
      draftText: draft.text,
      language: draft.language,
      model: draft.model,
      promptVersion: draft.promptVersion,
      flags: draft.flags,
    };
  }

  const reply = await Reply.create({
    agencyId: lead.agencyId,
    businessId: lead.businessId,
    leadId: lead._id,
    channel: body.channel,
    language: fields.language,
    draftText: fields.draftText,
    origin: fields.origin,
    createdBy: user.id,
    model: fields.model,
    promptVersion: fields.promptVersion,
    guardrailFlags: fields.flags,
  });
  return toReplyDto(reply.toObject(), { lead, business });
}

/** The person changes the wording. Only a draft can change. */
export async function editReply(user, replyId, { finalText }) {
  const reply = await loadReply(user, replyId);
  assertCapability(user, 'leads:work');
  const res = await Reply.updateOne({ ...replyScope(user, reply), status: 'draft' }, { finalText });
  if (res.matchedCount === 0) throw notEditable();
  return present(user, await Reply.findOne(replyScope(user, reply)).lean());
}

/**
 * The person opened the wa.me or mailto link. That is all it means: nothing says it was sent or
 * delivered. Never for a demo lead (its number is fictional) and never without a contact for the channel.
 */
export async function markOpened(user, replyId, { now = new Date() } = {}) {
  const reply = await loadReply(user, replyId);
  assertCapability(user, 'leads:work');
  const lead = await Lead.findOne(leadScope(user, reply.leadId)).lean();
  if (!lead) throw replyNotFound();
  if (reply.status === 'discarded') throw notEditable();
  const { disabledReason } = replyLink({ channel: reply.channel, contact: lead.contact, text: '' });
  if (disabledReason === 'demo_number') {
    throw new AppError('DEMO_NUMBER', 'This is a demo number, there is nobody to message');
  }
  if (disabledReason) {
    throw new AppError('NO_CONTACT_FOR_CHANNEL', 'This lead has no contact for that channel');
  }
  await Reply.updateOne({ ...replyScope(user, reply), openedAt: null }, { openedAt: now }); // first open only
  return present(user, await Reply.findOne(replyScope(user, reply)).lean());
}

/**
 * The person says they sent it. Sets the lead's firstResponseAt, once, through the same atomic
 * update every other path uses. Pressing it twice, or two people at once, changes nothing more.
 */
export async function markSent(user, replyId, { now = new Date() } = {}) {
  let reply = await loadReply(user, replyId);
  assertCapability(user, 'leads:work');
  for (let tries = 0; tries < 3; tries += 1) {
    if (reply.status === 'sent') return present(user, reply); // already done: same answer
    if (reply.status !== 'draft') throw notEditable();
    // The text is fixed here; the filter makes a concurrent edit lose or win cleanly.
    const finalText = reply.finalText ?? reply.draftText;
    const res = await Reply.updateOne(
      { ...replyScope(user, reply), status: 'draft', finalText: reply.finalText ?? null },
      { status: 'sent', sentAt: now, sentBy: user.id, finalText },
    );
    if (res.modifiedCount === 1) {
      if (await markFirstResponse(leadScope(user, reply.leadId), now)) {
        const lead = await Lead.findOne(leadScope(user, reply.leadId)).lean();
        if (lead) emitLeadUpdated(lead); // firstResponseAt just changed
      }
      return present(user, await Reply.findOne(replyScope(user, reply)).lean());
    }
    reply = await loadReply(user, replyId); // edited or sent meanwhile: look again
  }
  throw new AppError('CONFLICT', 'The reply keeps changing, try again');
}
