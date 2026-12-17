import { http } from '../../api/http';
import type {
  LeadDetail,
  LeadListMeta,
  LeadSource,
  LeadStatus,
  LeadSummary,
  LostReason,
  ManualChannel,
  TeamMember,
} from './types';

export interface LeadFilters {
  status: LeadStatus[];
  source: LeadSource[];
  /** '' = anyone, 'unassigned', or a user id. */
  assignee: string;
  awaiting: boolean;
  spam: 'hide' | 'include' | 'only';
  q: string;
  sort: 'newest' | 'hot' | 'oldest_awaiting';
}

export const DEFAULT_FILTERS: LeadFilters = {
  status: [],
  source: [],
  assignee: '',
  awaiting: false,
  spam: 'hide',
  q: '',
  sort: 'newest',
};

export const PAGE_SIZE = 25;

export function toListParams(
  f: LeadFilters,
  page: number,
  limit: number = PAGE_SIZE,
): URLSearchParams {
  const p = new URLSearchParams();
  p.set('page', String(page));
  p.set('limit', String(limit));
  p.set('sort', f.sort);
  p.set('spam', f.spam);
  f.status.forEach((s) => p.append('status', s));
  f.source.forEach((s) => p.append('source', s));
  if (f.assignee) p.set('assignedTo', f.assignee);
  if (f.awaiting) p.set('awaiting', 'true');
  if (f.q.trim().length >= 2) p.set('q', f.q.trim()); // the API refuses one-letter searches
  return p;
}

export async function listLeads(
  businessId: string,
  filters: LeadFilters,
  page: number,
  limit: number = PAGE_SIZE,
) {
  const { data } = await http.get<{ data: LeadSummary[]; meta: LeadListMeta }>(
    `/businesses/${businessId}/leads`,
    { params: toListParams(filters, page, limit) },
  );
  return data;
}

export async function listTeam(businessId: string): Promise<TeamMember[]> {
  const { data } = await http.get<{ data: TeamMember[] }>(`/businesses/${businessId}/team`);
  return data.data;
}

export async function getLead(id: string): Promise<LeadDetail> {
  const { data } = await http.get<{ lead: LeadDetail }>(`/leads/${id}`);
  return data.lead;
}

export interface TransitionInput {
  to: LeadStatus;
  expectedVersion: number;
  lostReason?: LostReason;
  wonValuePaise?: number;
}
export async function transitionLead(id: string, input: TransitionInput): Promise<LeadDetail> {
  const { data } = await http.post<{ lead: LeadDetail }>(`/leads/${id}/transition`, input);
  return data.lead;
}

export interface LeadPatch {
  assignedTo?: string | null;
  isSpam?: boolean;
  nextFollowUpAt?: string | null;
}
export async function updateLead(id: string, patch: LeadPatch): Promise<LeadDetail> {
  const { data } = await http.patch<{ lead: LeadDetail }>(`/leads/${id}`, patch);
  return data.lead;
}

/** Re-run the AI analysis (owner or admin). The API answers 202 with the lead, now "pending". */
export async function rerunTriage(id: string): Promise<LeadDetail> {
  const { data } = await http.post<{ lead: LeadDetail }>(`/leads/${id}/triage`);
  return data.lead;
}

export async function addNote(id: string, type: 'note' | 'call', text: string) {
  const { data } = await http.post<{ lead: LeadDetail }>(`/leads/${id}/notes`, { type, text });
  return data.lead;
}

export async function deleteNote(id: string, noteId: string) {
  const { data } = await http.delete<{ lead: LeadDetail }>(`/leads/${id}/notes/${noteId}`);
  return data.lead;
}

export async function deleteLead(id: string): Promise<void> {
  await http.delete(`/leads/${id}`);
}

export interface TodayData {
  asOf: string;
  awaitingReply: { total: number; data: (LeadSummary & { awaitingForMs: number })[] };
  followUpsDue: { total: number; data: LeadSummary[] };
}
export async function getToday(businessId: string): Promise<TodayData> {
  const { data } = await http.get<TodayData>(`/businesses/${businessId}/leads/today`);
  return data;
}

// ---- add a lead by hand ------------------------------------------------------------------------
export interface NewLeadInput {
  name: string;
  phone: string;
  email: string;
  message: string;
  channel: ManualChannel;
  budget: string;
  timeline: '' | 'immediate' | 'within_3_months' | 'later' | 'unknown';
}

/** One key per attempt: a retry after a lost answer returns the same lead instead of a second one. */
export function newLeadKey(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `m-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function createLead(businessId: string, input: NewLeadInput, idempotencyKey: string) {
  const body = {
    contact: { name: input.name, phone: input.phone, email: input.email },
    message: input.message,
    channel: input.channel,
    budget: input.budget,
    timeline: input.timeline,
  };
  const res = await http.post<{ lead: LeadSummary }>(`/businesses/${businessId}/leads`, body, {
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  // 201: new. 200: the server recognised the key and returned the lead it already had.
  return { lead: res.data.lead, created: res.status === 201 };
}
