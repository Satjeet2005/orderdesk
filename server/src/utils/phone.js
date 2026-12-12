import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

/**
 * Turns what a person typed into E.164, or null when it is not a valid number.
 * Default region IN, so "98765 43210" and "09876543210" work. Never throws.
 */
export function normalizePhone(raw, defaultCountry = 'IN') {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > 30) return null;
  try {
    const parsed = parsePhoneNumberFromString(trimmed, defaultCountry);
    return parsed?.isValid() ? parsed.number : null;
  } catch {
    return null;
  }
}
