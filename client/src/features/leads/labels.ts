import type { LeadAiSummary, LeadSource, LeadStatus, LostReason, ManualChannel } from './types';

export const STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  visit: 'Visit',
  negotiation: 'Negotiation',
  won: 'Won',
  lost: 'Lost',
};

export const SOURCE_LABEL: Record<LeadSource, string> = {
  web_form: 'Website form',
  meta_ads_sim: 'Meta ads',
  csv_import: 'CSV import',
  manual: 'Added by hand',
  voice_note: 'Voice note',
};

export const MANUAL_CHANNEL_LABEL: Record<ManualChannel, string> = {
  phone: 'Phone call',
  walk_in: 'Walk-in',
  whatsapp: 'WhatsApp',
  other: 'Other',
};

/** "Website form", or "Added by hand (Walk-in)" when we know how it arrived. */
export const sourceText = (lead: { source: LeadSource; manualChannel: ManualChannel | null }) =>
  lead.source === 'manual' && lead.manualChannel
    ? `${SOURCE_LABEL.manual} (${MANUAL_CHANNEL_LABEL[lead.manualChannel]})`
    : SOURCE_LABEL[lead.source];

export const LOST_REASON_LABEL: Record<LostReason, string> = {
  not_interested: 'Not interested',
  budget: 'Budget too low',
  bought_elsewhere: 'Bought elsewhere',
  unreachable: 'Could not reach them',
  spam: 'Spam',
  other: 'Other reason',
};

// Moving a lost lead back to "contacted" is a reopen; say so on the button.
export const moveLabel = (from: LeadStatus, to: LeadStatus): string =>
  from === 'lost' && to === 'contacted' ? 'Reopen lead' : `Move to ${STATUS_LABEL[to]}`;

/**
 * Where a score came from. Seeded demo data is scored by simple rules and must never look like a
 * model wrote it, so 'seed' says so plainly. Nothing in this app ever says "Gemini" for seed data.
 */
export function scoreSourceLabel(ai: Pick<LeadAiSummary, 'model' | 'score'>): string | null {
  if (ai.score === null && ai.model === null) return null;
  return ai.model === 'seed' ? 'Auto-scored (rules)' : 'AI-scored';
}

export const URGENCY_LABEL = { hot: 'Hot', warm: 'Warm', cold: 'Cold' } as const;
