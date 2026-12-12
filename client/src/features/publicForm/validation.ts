// Light, forgiving checks so people get quick feedback. The server is the real validator (it
// normalises phone numbers properly); this client deliberately does not ship a phone library.
export interface FormValues {
  name: string;
  phone: string;
  email: string;
  message: string;
  budget: string;
  timeline: string;
  consent: boolean;
}

export type FieldName = 'name' | 'phone' | 'email' | 'message' | 'budget' | 'consent';
export type FieldErrors = Partial<Record<FieldName, string>>;

export const FIELD_ORDER: FieldName[] = ['name', 'phone', 'email', 'message', 'budget', 'consent'];

const PHONE_CHARS = /^\+?[\d\s().-]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateForm(values: FormValues): FieldErrors {
  const errors: FieldErrors = {};
  const name = values.name.trim();
  if (name === '') errors.name = 'Enter your name.';
  else if (name.length > 80) errors.name = 'Use 80 characters or fewer.';

  const phone = values.phone.trim();
  const digits = phone.replace(/\D/g, '').length;
  if (phone === '') errors.phone = 'Enter your phone number.';
  else if (!PHONE_CHARS.test(phone) || digits < 7 || digits > 15) {
    errors.phone = 'Enter a valid phone number, for example 98765 43210.';
  }

  const email = values.email.trim();
  if (email !== '' && (!EMAIL.test(email) || email.length > 254)) {
    errors.email = 'Enter a valid email address, or leave this empty.';
  }

  const message = values.message.trim();
  if (message === '') errors.message = 'Tell us what you are looking for.';
  else if (message.length > 2000) errors.message = 'Use 2,000 characters or fewer.';

  if (values.budget.trim().length > 40) errors.budget = 'Use 40 characters or fewer.';
  if (!values.consent) errors.consent = 'Please tick the box so we can contact you.';
  return errors;
}
