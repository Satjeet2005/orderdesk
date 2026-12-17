// Shapes the lead API returns (server/src/services/dto.js). Money is integer paise.
export const STATUSES = [
  'new',
  'contacted',
  'qualified',
  'visit',
  'negotiation',
  'won',
  'lost',
] as const;
export type LeadStatus = (typeof STATUSES)[number];

export const SOURCES = ['web_form', 'meta_ads_sim', 'csv_import', 'manual', 'voice_note'] as const;
export const MANUAL_CHANNELS = ['phone', 'walk_in', 'whatsapp', 'other'] as const;
export type ManualChannel = (typeof MANUAL_CHANNELS)[number];
export type LeadSource = (typeof SOURCES)[number];

export const LOST_REASONS = [
  'not_interested',
  'budget',
  'bought_elsewhere',
  'unreachable',
  'spam',
  'other',
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

export interface LeadContact {
  name: string;
  phone: string | null;
  phoneRaw: string | null;
  email: string | null;
  isDemo: boolean;
}

export interface LeadAiBase {
  status: string;
  urgency: 'hot' | 'warm' | 'cold' | null;
  score: number | null;
  /** 'seed' for demo data: scored by rules, never by a model. */
  model: string | null;
}

/** The few extracted values an inbox row shows. No quotes, no summary. */
export interface LeadFacts {
  budgetMinPaise: number | null;
  budgetMaxPaise: number | null;
  location: string | null;
  requirement: string | null;
}

export interface LeadAiSummary extends LeadAiBase {
  facts: LeadFacts | null;
}

export interface LeadSummary {
  id: string;
  businessId: string;
  source: LeadSource;
  /** How a hand-added lead reached the business; null for every other source. */
  manualChannel: ManualChannel | null;
  status: LeadStatus;
  version: number;
  contact: LeadContact;
  messagePreview: string;
  language: string | null;
  ai: LeadAiSummary;
  isSpam: boolean;
  spamReason: string | null;
  duplicateOf: string | null;
  assignedTo: string | null;
  firstResponseAt: string | null;
  nextFollowUpAt: string | null;
  tags: string[];
  campaign: string | null;
  createdAt: string;
  /** Moves THIS caller may make now, from the server's table. */
  allowedTransitions: LeadStatus[];
}

export interface LeadNote {
  id: string;
  type: 'note' | 'call';
  text: string;
  by: string;
  at: string;
  canDelete: boolean;
}

export interface LeadDetail extends Omit<LeadSummary, 'ai'> {
  message: string;
  attribution: {
    pageUrl?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    referrerHost?: string;
  } | null;
  formAnswers: { budget?: string; timeline?: string } | null;
  consent: { given: boolean; at: string | null; textVersion: number } | null;
  ai: LeadAiBase & {
    summary: string | null;
    extracted: Record<string, unknown> | null;
    /** The visitor's own words behind each kept value ('' when none). Null for older leads and seed data. */
    evidence: Record<string, string> | null;
    /** Who decided the timeline: the visitor's form choice, our rules, or the model's quote. */
    timelineSource: 'form' | 'rules' | 'model' | null;
    reasons: string[];
    isSpam: boolean | null;
    spamReason: string | null;
    error: string | null;
  };
  wonValuePaise: number | null;
  updatedAt: string;
  statusHistory: {
    status: LeadStatus;
    at: string;
    by: string | null;
    lostReason: LostReason | null;
    wonValuePaise: number | null;
  }[];
  notes: LeadNote[];
  activity: { type: string; at: string; by: string | null }[];
  people: Record<string, string>;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
}

export interface LeadListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
