import type { LeadDetail } from '../leads/types';

// What the AI card shows, decided in one place so every state is a case of one switch.
export type AiCardState =
  | { kind: 'pending' }
  | { kind: 'done' }
  | { kind: 'seed' } // demo data scored by rules; never presented as model output
  | {
      kind: 'unavailable';
      reason: 'budget' | 'not_configured' | 'not_enabled' | 'spam' | 'failed' | 'unknown';
    };

export function aiCardState(ai: LeadDetail['ai']): AiCardState {
  if (ai.model === 'seed' && ai.score !== null) return { kind: 'seed' };
  switch (ai.status) {
    case 'pending':
      return { kind: 'pending' };
    case 'done':
      return { kind: 'done' };
    case 'failed':
      return {
        kind: 'unavailable',
        reason: ai.error === 'budget_exhausted' ? 'budget' : 'failed',
      };
    case 'skipped':
      if (ai.error === 'not_configured') return { kind: 'unavailable', reason: 'not_configured' };
      if (ai.error === 'ai_not_enabled') return { kind: 'unavailable', reason: 'not_enabled' };
      if (ai.isSpam) return { kind: 'unavailable', reason: 'spam' };
      return { kind: 'unavailable', reason: 'unknown' };
    default:
      return { kind: 'unavailable', reason: 'unknown' };
  }
}

export const UNAVAILABLE_TEXT: Record<
  Extract<AiCardState, { kind: 'unavailable' }>['reason'],
  string
> = {
  budget: 'Today’s AI limit has been reached, so this lead was not analysed.',
  not_configured: 'AI analysis is not switched on for this server.',
  not_enabled: 'AI analysis is not enabled for this account.',
  spam: 'Our spam rules caught this lead, so it was not sent for analysis.',
  failed: 'The analysis could not be completed.',
  unknown: 'This lead has not been analysed.',
};

const TIMELINE_LABEL: Record<string, string> = {
  within_2_weeks: 'Within 2 weeks',
  one_to_3_months: 'In 1 to 3 months',
  three_to_6_months: 'In 3 to 6 months',
  later: 'Later than 6 months',
  immediate: 'As soon as possible',
  within_3_months: 'Within 3 months',
};
const INTENT_LABEL: Record<string, string> = {
  buy: 'Wants to buy',
  rent: 'Wants to rent',
  sell: 'Wants to sell',
  book: 'Wants to book',
  enquire: 'Enquiring',
};
export const TIMELINE_SOURCE_TEXT = {
  form: 'chosen by the visitor on the form',
  rules: 'read from their words by our rules',
  model: 'suggested by the AI from their words',
} as const;

export interface ExtractedRow {
  key: string;
  label: string;
  value: string;
  /** The visitor's own words behind the value; '' when there are none to show. */
  quote: string;
}

const lakhs = (paise: number): string => {
  const rupees = paise / 100;
  if (rupees >= 10_000_000) return `₹${+(rupees / 10_000_000).toFixed(2)} crore`;
  if (rupees >= 100_000) return `₹${+(rupees / 100_000).toFixed(2)} lakh`;
  return `₹${new Intl.NumberFormat('en-IN').format(Math.round(rupees))}`;
};

/** Only values that were kept; a value without evidence is shown without a quote, never with one made up. */
export function extractedRows(ai: LeadDetail['ai']): ExtractedRow[] {
  const x = ai.extracted ?? {};
  const ev = ai.evidence ?? {};
  const rows: ExtractedRow[] = [];
  const add = (key: string, label: string, value: string, evKey = key) => {
    if (value) rows.push({ key, label, value, quote: ev[evKey] ?? '' });
  };
  const intent = typeof x.intent === 'string' ? x.intent : '';
  add('intent', 'What they want', INTENT_LABEL[intent] ?? '');
  const timeline = typeof x.timeline === 'string' ? x.timeline : '';
  add('timeline', 'When', TIMELINE_LABEL[timeline] ?? '');
  const min = typeof x.budgetMinPaise === 'number' ? x.budgetMinPaise : null;
  const max = typeof x.budgetMaxPaise === 'number' ? x.budgetMaxPaise : null;
  let budget = '';
  if (min && max && min !== max) budget = `${lakhs(min)} to ${lakhs(max)}`;
  else if (max && !min) budget = `Up to ${lakhs(max)}`;
  else if (min && !max) budget = `From ${lakhs(min)}`;
  else if (min && max) budget = lakhs(max);
  add('budget', 'Budget', budget);
  const locations = Array.isArray(x.locations)
    ? x.locations.filter((l) => typeof l === 'string')
    : [];
  add('location', 'Where', locations.join(', '));
  const requirement = typeof x.requirement === 'string' ? x.requirement : '';
  add('requirement', 'Requirement', requirement);
  return rows;
}
