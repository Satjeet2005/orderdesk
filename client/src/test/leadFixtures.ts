import type { InternalAxiosRequestConfig } from 'axios';
import type { FakeHandler } from './fakeApi';
import type { LeadDetail, LeadStatus, LeadSummary, TeamMember } from '../features/leads/types';
import type { Role, User } from '../types/api';

export const makeUser = (role: Role = 'business_owner', businessId = 'b1'): User => ({
  id: `u-${role}`,
  name: `Demo ${role}`,
  email: `${role}@jawab.demo`,
  role,
  agencyId: 'a1',
  businessId: role === 'agency_admin' ? null : businessId,
  mustChangePassword: false,
  isDemoAccount: true,
});

// What the server would send for a caller of this role (the table lives on the server).
export const movesFor = (status: LeadStatus, role: Role): LeadStatus[] => {
  const all: Record<LeadStatus, LeadStatus[]> = {
    new: ['contacted', 'lost'],
    contacted: ['qualified', 'lost'],
    qualified: ['visit', 'negotiation', 'lost'],
    visit: ['negotiation', 'won', 'lost'],
    negotiation: ['won', 'lost'],
    lost: role === 'business_staff' ? [] : ['contacted'],
    won: [],
  };
  return all[status];
};

let n = 0;
export function makeLead(
  over: Partial<LeadSummary> = {},
  role: Role = 'business_owner',
): LeadSummary {
  n += 1;
  const status = over.status ?? 'new';
  return {
    id: `l${n}`,
    businessId: 'b1',
    source: 'web_form',
    manualChannel: null,
    status,
    version: 0,
    contact: {
      name: `Person ${n}`,
      phone: '+919876543210',
      phoneRaw: null,
      email: null,
      isDemo: false,
      ...over.contact,
    },
    messagePreview: `Message ${n}`,
    language: 'en',
    ai: { status: 'done', urgency: 'hot', score: 80, facts: null, model: 'seed' },
    isSpam: false,
    spamReason: null,
    duplicateOf: null,
    assignedTo: null,
    firstResponseAt: null,
    nextFollowUpAt: null,
    tags: [],
    campaign: null,
    createdAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    allowedTransitions: movesFor(status, role),
    ...over,
  };
}

export function makeDetail(
  over: Partial<LeadDetail> = {},
  role: Role = 'business_owner',
): LeadDetail {
  const base = makeLead({}, role);
  const status = over.status ?? base.status;
  return {
    ...base,
    message: 'I want a 2 BHK in Sector 70, budget 60 lakh.',
    attribution: null,
    formAnswers: null,
    consent: null,
    ai: {
      status: base.ai.status,
      urgency: base.ai.urgency,
      score: base.ai.score,
      model: base.ai.model,
      summary: 'Wants a flat.',
      extracted: null,
      evidence: null,
      timelineSource: null,
      reasons: ['Genuine enquiry with contact details', 'States a budget'],
      isSpam: false,
      spamReason: null,
      error: null,
    },
    wonValuePaise: null,
    updatedAt: base.createdAt,
    statusHistory: [
      { status: 'new', at: base.createdAt, by: null, lostReason: null, wonValuePaise: null },
    ],
    notes: [],
    activity: [],
    people: { 'u-business_owner': 'Demo Owner' },
    ...over,
    allowedTransitions: over.allowedTransitions ?? movesFor(status, role),
  };
}

// Real ids are 24-character hex strings; the inbox ignores an assignee filter that is not one.
export const OWNER_ID = '5f0000000000000000000001';
export const STAFF_ID = '5f0000000000000000000002';
export const TEAM: TeamMember[] = [
  { id: OWNER_ID, name: 'Demo Owner', role: 'business_owner' },
  { id: STAFF_ID, name: 'Demo Staff', role: 'business_staff' },
];

export const unauthorized = {
  status: 401,
  data: { error: { code: 'UNAUTHENTICATED', message: 'no session' } },
};
export const errorReply = (status: number, code: string, message = 'x', details?: unknown) => ({
  status,
  data: { error: { code, message, details } },
});

/** Reads a repeated query parameter the way the API would. */
export const paramsOf = (config: InternalAxiosRequestConfig): URLSearchParams =>
  config.params instanceof URLSearchParams ? config.params : new URLSearchParams();

export const sessionFor = (user: User): Record<string, FakeHandler> => ({
  'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
  'GET /auth/me': () => ({ status: 200, data: { user } }),
  'POST /auth/logout': () => ({ status: 204 }),
});
