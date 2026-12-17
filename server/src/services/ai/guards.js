// Prompt-injection and output guards (PRD 11.1, 11.3). Everything here is pure string logic: no
// network, no SDK. Enquiry text, business knowledge and CSV cells are DATA. These helpers keep them
// inside a delimited block the model cannot close, detect a leaked secret in the output, and check
// a draft or an extraction against what the lead really wrote. The model never decides any of it.

import { randomBytes } from 'node:crypto';
import { parseInrBudget } from '../../utils/inrAmount.js';

// ---------------------------------------------------------------- untrusted text in the prompt

// Built from numeric ranges so no invisible character ever sits in this source file.
const classOf = (ranges) =>
  new RegExp(
    `[${ranges.map(([lo, hi]) => `${String.fromCodePoint(lo)}-${String.fromCodePoint(hi)}`).join('')}]`,
    'g',
  );

// Invisible characters used to hide instructions or reorder text: soft hyphen, zero-width
// (incl. ZWJ/ZWNJ), bidi controls, word joiner and invisible operators, BOM.
const INVISIBLE = classOf([
  [0x00ad, 0x00ad],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
]);
// C0 and C1 controls except tab (09), line feed (0A) and carriage return (0D, normalised first).
const CONTROL = classOf([
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
]);

/**
 * Makes untrusted text safe to place in a prompt block: NFC, no control or invisible characters,
 * no runs of `<`/`>` that could imitate our delimiters, bounded length (code points).
 */
export function sanitiseUntrusted(text, { maxLength = 2000 } = {}) {
  if (typeof text !== 'string') return '';
  const cleaned = text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .replace(INVISIBLE, '')
    .replace(/[<>]{3,}/g, ' ');
  return Array.from(cleaned).slice(0, maxLength).join('');
}

/** A fresh unguessable delimiter per request. */
export function newBoundary() {
  return `B${randomBytes(12).toString('hex')}`;
}

/** A fresh secret planted in the system prompt; it must never appear in any output. */
export function newCanary() {
  return `CANARY-${randomBytes(8).toString('hex')}`;
}

/**
 * Wraps untrusted text in a block that carries the per-request boundary. The text is sanitised
 * first; if it still contains the boundary (it cannot be guessed, but we do not rely on that)
 * the call is refused.
 */
export function wrapUntrusted(label, text, boundary, options) {
  if (!/^[a-z_]{1,30}$/.test(label)) throw new Error('Invalid block label');
  if (!/^B[0-9a-f]{24}$/.test(boundary)) throw new Error('Invalid boundary');
  const body = sanitiseUntrusted(text, options);
  if (body.includes(boundary)) throw new Error('Untrusted text contains the boundary');
  return `<<<BEGIN ${label} ${boundary}>>>\n${body}\n<<<END ${label} ${boundary}>>>`;
}

/**
 * Wraps a whole object of untrusted fields as ONE JSON document inside the block. Every string in it
 * is sanitised first; JSON escaping then keeps quotes and newlines inside their string, so no field
 * can start a new line of the prompt, forge a delimiter or break out of its value.
 */
export function wrapUntrustedJson(label, fields, boundary, options) {
  const clean = (v) => {
    if (typeof v === 'string') return sanitiseUntrusted(v, options);
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [sanitiseUntrusted(k, { maxLength: 60 }), clean(x)]),
      );
    return v;
  };
  return wrapUntrusted(label, JSON.stringify(clean(fields)), boundary, { maxLength: 1_000_000 });
}

const squash = (s) => s.toLowerCase().replace(/[\s\-_]+/g, '');

/** True when any string in `value` (keys and values, any depth) contains any of the secrets. */
export function leaksSecret(value, secrets) {
  const needles = secrets.filter((s) => typeof s === 'string' && s !== '').map(squash);
  if (needles.length === 0) return false;
  const seen = new Set();
  const walk = (v) => {
    if (typeof v === 'string') {
      const flat = squash(v);
      return needles.some((n) => flat.includes(n));
    }
    if (v && typeof v === 'object') {
      if (seen.has(v)) return false;
      seen.add(v);
      return Object.entries(v).some(([k, inner]) => walk(k) || walk(inner));
    }
    return false;
  };
  return walk(value);
}

const words = (text) =>
  foldForEvidence(text)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/**
 * True when any run of `n` consecutive words of `reference` (our system prompt) appears in any
 * string inside `value`. A model that was talked into reciting its instructions trips this.
 */
export function sharesNgram(value, reference, n = 6) {
  const ref = words(reference);
  if (ref.length < n) return false;
  const grams = new Set();
  for (let i = 0; i + n <= ref.length; i += 1) grams.add(ref.slice(i, i + n).join(' '));
  const seen = new Set();
  const walk = (v) => {
    if (typeof v === 'string') {
      const w = words(v);
      for (let i = 0; i + n <= w.length; i += 1)
        if (grams.has(w.slice(i, i + n).join(' '))) return true;
      return false;
    }
    if (v && typeof v === 'object') {
      if (seen.has(v)) return false;
      seen.add(v);
      return Object.values(v).some(walk);
    }
    return false;
  };
  return walk(value);
}

/** Removes every URL, phone number and e-mail address (used for text that is only ever shown, such as a summary). */
export function stripContactData(text) {
  return guardReplyText(text, {}).text;
}

// ---------------------------------------------------------------- evidence quotes

/** Same text for comparison: NFC, no invisible characters, lower case, whitespace runs -> one space. */
export function foldForEvidence(text) {
  return String(text)
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Is `quote` really in `message`? Compared after NFC, case and whitespace folding. */
export function quoteInMessage(quote, message) {
  if (typeof quote !== 'string' || typeof message !== 'string') return false;
  const q = foldForEvidence(quote);
  if (q === '') return false;
  return foldForEvidence(message).includes(q);
}

/**
 * Budget evidence: the quote must really be in the original message AND, parsed on its own, give
 * exactly the budget that is about to be stored. A quote like "2bhk 60 lakh tak" supports a 60 lakh
 * ceiling; a quote that does not contain the amount, or one the model invented, supports nothing.
 */
export function budgetQuoteSupports(quote, message, { minPaise = null, maxPaise = null } = {}) {
  if (!quoteInMessage(quote, message)) return false;
  const parsed = parseInrBudget(quote);
  return parsed !== null && parsed.minPaise === minPaise && parsed.maxPaise === maxPaise;
}

/**
 * `evidence` maps a field name to the quote the model says supports it (or null/empty when the
 * model found nothing). Returns the fields whose quote is NOT in the original message; a field
 * without a quote is not "unsupported", it simply has nothing to check.
 */
export function unsupportedEvidence(evidence, message) {
  const bad = [];
  for (const [field, quote] of Object.entries(evidence ?? {})) {
    if (quote === null || quote === undefined || quote === '') continue;
    if (!quoteInMessage(quote, message)) bad.push(field);
  }
  return bad;
}

// ---------------------------------------------------------------- reply text guardrails

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SCHEME_URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const BARE_DOMAIN_RE =
  /(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:com|in|co|org|net|io|app|me|ly|link|info|biz|xyz|online|site|shop|store|dev|ai|gov|edu)(?:\/[^\s<>"')\]]*)?(?![\w@-])/gi;
const PHONE_RE = /(?<![\w₹.])\+?\d[\d\s().-]{8,}\d(?!\w)/g;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/;
const TRAILING_PUNCT = /[.,;:!?]+$/;

function hostOf(raw) {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

const last10 = (s) => s.replace(/\D/g, '').slice(-10);
const tidy = (s) => s.replace(/[ \t]{2,}/g, ' ').replace(/ +([.,;:!?])/g, '$1');

/**
 * Applies the PRD 11.3 guardrails to a draft. URLs other than the business website's host,
 * phone numbers other than the display number, and e-mail addresses other than the business
 * e-mail are removed (flags `url_removed`, `phone_removed`, `email_removed`). A rupee amount that is
 * in neither the knowledge text nor the lead's message is only flagged (`unverified_amount`), so
 * the human sees it; it is never silently removed.
 */
export function guardReplyText(
  text,
  { website, displayPhone, businessEmail, knowledgeText, leadMessage } = {},
) {
  const flags = new Set();
  let out = typeof text === 'string' ? text : '';

  // [label](url) -> "label url" so the URL check sees the real target.
  out = out.replace(/\[([^\]]*)\]\(([^)\s]*)\)/g, '$1 $2');

  const allowedEmail =
    typeof businessEmail === 'string' ? businessEmail.trim().toLowerCase() : null;
  out = out.replace(EMAIL_RE, (m) => {
    if (allowedEmail && m.toLowerCase() === allowedEmail) return m;
    flags.add('email_removed');
    return '';
  });

  const allowedHost = typeof website === 'string' && website.trim() ? hostOf(website.trim()) : null;
  const dropUrl = (m) => {
    const core = m.replace(TRAILING_PUNCT, '');
    const tail = m.slice(core.length);
    const host = hostOf(core);
    if (allowedHost && host === allowedHost) return m;
    flags.add('url_removed');
    return tail;
  };
  out = out.replace(SCHEME_URL_RE, dropUrl).replace(BARE_DOMAIN_RE, dropUrl);

  const allowedTail =
    typeof displayPhone === 'string' && displayPhone ? last10(displayPhone) : null;
  out = out.replace(PHONE_RE, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15 || DATE_LIKE.test(m.trim())) return m;
    if (allowedTail && last10(m) === allowedTail) return m;
    flags.add('phone_removed');
    return '';
  });

  out = tidy(out).trim();

  const known = new Set([...amountsIn(knowledgeText), ...amountsIn(leadMessage)]);
  if ([...amountsIn(out)].some((p) => !known.has(p))) flags.add('unverified_amount');

  return { text: out, flags: [...flags] };
}

// A rupee amount as people write it: ₹500, Rs 4,500, 55 lakh, 1.2 crore, 50k, 3000 rupees, and the same
// in Devanagari and Gurmukhi (60 लाख, 3000 रुपये, 60 ਲੱਖ, 3000 ਰੁਪਏ). Patterns are written in NFC because
// the draft text is NFC and letters such as ड़ and ਜ਼ decompose under NFC.
const nfc = (words) => words.map((w) => w.normalize('NFC')).join('|');
// Written with escapes: these three words use letters (ड़ ज़) that have a precomposed form, and the
// text we match is NFC (decomposed), so the patterns must go through nfc() to line up.
const AMOUNT_UNITS = nfc([
  'lakhs?',
  'lacs?',
  'crores?',
  'cr',
  'k',
  'thousand',
  'hazaar',
  'hajar',
  'लाख',
  '\u0915\u0930\u094B\u095C',
  'करोड',
  '\u0939\u095B\u093E\u0930',
  'हजार',
  'ਲੱਖ',
  'ਕਰੋੜ',
  '\u0A39\u0A5B\u0A3E\u0A30',
]);
const CURRENCY_WORDS = nfc([
  'rupees?',
  'rupaye',
  'rupaiye',
  'rupay',
  'रुपये',
  'रुपए',
  'रुपया',
  'ਰੁਪਏ',
  'ਰੁਪਈਏ',
]);
const NUMBER = '[\\d०-९੦-੯][\\d,०-९੦-੯]*(?:\\.[\\d०-९੦-੯]+)?';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{M}])';
const AMOUNT_IN_TEXT = new RegExp(
  `(?:₹|\\brs\\.?|\\binr)\\s*${NUMBER}(?:\\s*(?:${AMOUNT_UNITS})${NOT_LETTER_AFTER})?` +
    `|${NUMBER}\\s*(?:${AMOUNT_UNITS}|${CURRENCY_WORDS})${NOT_LETTER_AFTER}`,
  'giu',
);

/** Every rupee amount written in `text`, as integer paise. */
export function amountsIn(text) {
  const found = new Set();
  if (typeof text !== 'string') return found;
  for (const m of text.matchAll(AMOUNT_IN_TEXT)) {
    const parsed = parseInrBudget(m[0]);
    if (parsed?.minPaise) found.add(parsed.minPaise);
  }
  return found;
}

// ---------------------------------------------------------------- script check

const COUNT = {
  devanagari: /\p{Script=Devanagari}/u,
  gurmukhi: /\p{Script=Gurmukhi}/u,
  latin: /\p{Script=Latin}/u,
};

/** Share of letters in each script, 0..1 (all 0 when there are no letters). */
export function scriptShares(text) {
  const counts = { devanagari: 0, gurmukhi: 0, latin: 0, total: 0 };
  for (const ch of String(text ?? '')) {
    if (!/\p{L}/u.test(ch)) continue;
    counts.total += 1;
    for (const key of Object.keys(COUNT)) if (COUNT[key].test(ch)) counts[key] += 1;
  }
  const share = (n) => (counts.total ? n / counts.total : 0);
  return {
    devanagari: share(counts.devanagari),
    gurmukhi: share(counts.gurmukhi),
    latin: share(counts.latin),
    letters: counts.total,
  };
}

/**
 * Is the text written in the script the lead's language calls for? Hindi needs Devanagari, Punjabi
 * needs Gurmukhi, English and Hinglish need Latin. "other" is not checked. No letters at all fails.
 */
export function scriptMatchesLanguage(text, language) {
  const s = scriptShares(text);
  if (s.letters === 0) return false;
  switch (language) {
    case 'hi':
      return s.devanagari >= 0.5;
    case 'pa':
      return s.gurmukhi >= 0.5;
    case 'en':
    case 'hinglish':
      return s.latin >= 0.9;
    default:
      return true;
  }
}
