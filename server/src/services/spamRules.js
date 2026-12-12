// Deterministic spam rules (PRD 9.2). Pure: no database, no clock. First matching rule wins.
// Spam leads are kept but hidden, and are not sent to AI.

export const SPAM_REASONS = [
  'honeypot',
  'too_fast',
  'too_many_urls',
  'only_urls',
  'repeated_characters',
  'invalid_phone',
];

// http(s):// and www. links, plus bare domains on common TLDs ("buy now cheap.xyz").
const URL_PATTERN =
  /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|biz|xyz|ru|top|click|online|site|shop|io|co|in)\b(?:\/\S*)?/gi;

export const countUrls = (text) => (text.match(URL_PATTERN) ?? []).length;

// Only links, whitespace and punctuation: nothing a human wrote.
const onlyUrls = (text) =>
  countUrls(text) > 0 && text.replace(URL_PATTERN, '').replace(/[\s\p{P}\p{S}]/gu, '') === '';

// "aaaaaaa", "asdasdasdasd": one to four characters repeated at least four times, nothing else.
const repeated = (text) => /^(.{1,4})\1{3,}$/su.test(text.replace(/\s+/gu, ''));

/**
 * @param {object} input
 * @param {boolean} [input.honeypotFilled]
 * @param {boolean} [input.tooFast]       decided by the caller from the signed render token
 * @param {string}  [input.message]
 * @param {boolean} input.phoneValid
 * @param {boolean} input.hasEmail
 * @returns {{ isSpam: boolean, reason?: string }}
 */
export function evaluateSpam({ honeypotFilled, tooFast, message = '', phoneValid, hasEmail }) {
  const text = message.trim();
  if (honeypotFilled) return { isSpam: true, reason: 'honeypot' };
  if (tooFast) return { isSpam: true, reason: 'too_fast' };
  if (countUrls(text) > 2) return { isSpam: true, reason: 'too_many_urls' };
  if (onlyUrls(text)) return { isSpam: true, reason: 'only_urls' };
  if (text.length > 0 && repeated(text)) return { isSpam: true, reason: 'repeated_characters' };
  if (!phoneValid && !hasEmail) return { isSpam: true, reason: 'invalid_phone' };
  return { isSpam: false };
}
