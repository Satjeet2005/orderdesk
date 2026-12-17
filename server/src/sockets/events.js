import { logger } from '../utils/logger.js';

// What is sent, and to whom. Every payload is built key by key from an allowlist (never by
// spreading a document), so a field added to the Lead model cannot leak into an event. No message
// text, name, phone or e-mail is ever sent: a browser that gets an event refetches the lead through
// the normal, authorised API.
//
// Events are emitted AFTER the database write has succeeded, by the caller, and never throw: a
// failure to notify must not fail the request that caused it.

export const EVENTS = Object.freeze({
  LEAD_CREATED: 'lead:created',
  LEAD_TRIAGED: 'lead:triaged',
  LEAD_UPDATED: 'lead:updated',
});

// Exact keys of every payload. tests/realtimeEvents.test.js fails if any of these changes.
export const PAYLOAD_KEYS = Object.freeze({
  [EVENTS.LEAD_CREATED]: ['businessId', 'createdAt', 'leadId', 'source'],
  [EVENTS.LEAD_TRIAGED]: ['businessId', 'language', 'leadId', 'score', 'urgency'],
  [EVENTS.LEAD_UPDATED]: ['assignedTo', 'businessId', 'leadId', 'status', 'updatedAt', 'version'],
});

let current = null;
/** Called once at startup with the realtime server; tests call it with a stand-in or null. */
export const setRealtime = (realtime) => {
  current = realtime;
};

const id = (v) => (v ? String(v) : null);

// The rooms come from the lead's OWN agency and business, as stored: the agency room reaches that
// agency's admins only, the business room that business's people only.
const roomsOf = (lead) => [`business:${lead.businessId}`, `agency:${lead.agencyId}`];

function publish(event, lead, payload) {
  if (!current) return;
  try {
    current.emitTo(roomsOf(lead), event, payload);
    logger.debug({ event }, 'Event emitted');
  } catch (err) {
    logger.error({ errName: err?.name, event }, 'Could not emit event');
  }
}

export const emitLeadCreated = (lead) =>
  publish(EVENTS.LEAD_CREATED, lead, {
    leadId: id(lead._id),
    businessId: id(lead.businessId),
    source: lead.source,
    createdAt: lead.createdAt,
  });

export const emitLeadTriaged = (lead) =>
  publish(EVENTS.LEAD_TRIAGED, lead, {
    leadId: id(lead._id),
    businessId: id(lead.businessId),
    urgency: lead.ai?.urgency ?? null,
    score: lead.ai?.score ?? null,
    language: lead.language ?? null,
  });

export const emitLeadUpdated = (lead) =>
  publish(EVENTS.LEAD_UPDATED, lead, {
    leadId: id(lead._id),
    businessId: id(lead.businessId),
    status: lead.status,
    version: lead.version ?? 0,
    assignedTo: id(lead.assignedTo),
    updatedAt: lead.updatedAt,
  });

// Account changes end that account's sockets at once (the periodic recheck is the backstop).
export const disconnectUserSockets = (userId) => current?.disconnectUser(userId);
export const disconnectBusinessSockets = (businessId) => current?.disconnectBusiness(businessId);
