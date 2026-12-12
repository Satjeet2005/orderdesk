import type { NewLeadInput } from './api';

export const EMPTY_NEW_LEAD: Omit<NewLeadInput, 'channel'> & {
  channel: NewLeadInput['channel'] | '';
} = {
  name: '',
  phone: '',
  email: '',
  message: '',
  channel: '',
  budget: '',
  timeline: '',
};

export type NewLeadForm = typeof EMPTY_NEW_LEAD;
export type NewLeadField = keyof NewLeadForm;
export type NewLeadErrors = Partial<Record<NewLeadField, string>>;

// A cheap look only, to catch typos before sending. The SERVER decides what is a real number
// (libphonenumber lives there): digits, spaces, dots, dashes, brackets and a leading +, 7 to 15 digits.
const PHONE_CHARS = /^\+?[\d\s().-]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateNewLead(form: NewLeadForm): NewLeadErrors {
  const errors: NewLeadErrors = {};
  const name = form.name.trim();
  const phone = form.phone.trim();
  const email = form.email.trim();

  if (!name) errors.name = 'Enter the name.';
  else if (name.length > 80) errors.name = 'Use 80 characters or fewer.';

  if (phone) {
    const digits = phone.replace(/\D/g, '').length;
    if (!PHONE_CHARS.test(phone) || digits < 7 || digits > 15) {
      errors.phone = 'Enter a phone number, for example 98765 43210.';
    }
  }
  if (email && (!EMAIL.test(email) || email.length > 254)) {
    errors.email = 'Enter a valid email address.';
  }
  if (!phone && !email) {
    errors.phone = 'Enter a phone number or an email address, so someone can reach them.';
  }
  if (!form.channel) errors.channel = 'Choose how they got in touch.';
  if (form.budget.trim().length > 40) errors.budget = 'Use 40 characters or fewer.';
  if (form.message.trim().length > 2000) errors.message = 'Use 2,000 characters or fewer.';
  return errors;
}

/** Server validation paths ("body.contact.phone") to the form's fields. */
const FIELD_FOR_PATH: Record<string, NewLeadField> = {
  'body.contact.name': 'name',
  'body.contact.phone': 'phone',
  'body.contact.email': 'email',
  'body.message': 'message',
  'body.channel': 'channel',
  'body.budget': 'budget',
  'body.timeline': 'timeline',
};

export function serverFieldErrors(details: unknown): { fields: NewLeadErrors; other: string[] } {
  const out = { fields: {} as NewLeadErrors, other: [] as string[] };
  if (!Array.isArray(details)) return out;
  for (const item of details as { path?: unknown; message?: unknown }[]) {
    if (typeof item?.message !== 'string') continue;
    const field = typeof item.path === 'string' ? FIELD_FOR_PATH[item.path] : undefined;
    if (field) out.fields[field] ??= item.message;
    else out.other.push(item.message);
  }
  return out;
}
