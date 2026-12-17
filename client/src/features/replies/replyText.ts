import type { GuardFlag } from './types';

export const FLAG_TEXT: Record<GuardFlag, string> = {
  url_removed: 'A web link was removed from the draft.',
  phone_removed: 'A phone number was removed from the draft.',
  email_removed: 'An email address was removed from the draft.',
  unverified_amount:
    'The draft mentions a rupee amount we could not find in your business details or in the enquiry. Check it before you send.',
  unsupported_fact:
    'The draft may say something that is not in your business details. Read it carefully.',
};

// A rupee amount as people write it: ₹60 lakh, Rs. 45,00,000, 1.2 crore, 50k, 60 लाख, 3000 rupees,
// 3000 रुपये. The server detects the same set (guards.js, amountsIn) and flags the draft; this only
// shows WHERE they are. Words with ड़ ज़ are listed in precomposed and decomposed spelling because
// the draft text from the server is NFC (decomposed).
const both = (words: string[]): string =>
  [...new Set(words.flatMap((w) => [w, w.normalize('NFC')]))].join('|');
const UNIT = `(?:${both([
  'lakhs?',
  'lacs?',
  'crores?',
  'cr',
  'hazaar',
  'hajar',
  'thousand',
  'k',
  'लाख',
  '\u0915\u0930\u094B\u095C',
  'करोड',
  '\u0939\u095B\u093E\u0930',
  'हजार',
  'ਲੱਖ',
  'ਕਰੋੜ',
  '\u0A39\u0A5B\u0A3E\u0A30',
])})`;
const CURRENCY = `(?:${both(['rupees?', 'rupaye', 'rupaiye', 'rupay', 'रुपये', 'रुपए', 'रुपया', 'ਰੁਪਏ', 'ਰੁਪਈਏ'])})`;
const NUM = '[\\d०-९੦-੯][\\d,०-९੦-੯]*(?:\\.[\\d०-९੦-੯]+)?';
const END = '(?![\\p{L}\\p{M}])';
const AMOUNT = new RegExp(
  `(?:(?:₹|rs\\.?|inr)\\s?${NUM}(?:\\s?${UNIT}${END})?|${NUM}\\s?(?:${UNIT}|${CURRENCY})${END})`,
  'giu',
);

export interface Piece {
  text: string;
  amount: boolean;
}

/** Splits a message so the amounts can be highlighted. Concatenating the pieces gives the text back. */
export function splitAmounts(text: string): Piece[] {
  const pieces: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(AMOUNT)) {
    const at = m.index ?? 0;
    if (at > last) pieces.push({ text: text.slice(last, at), amount: false });
    pieces.push({ text: m[0], amount: true });
    last = at + m[0].length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last), amount: false });
  return pieces;
}

export const needsAmountCheck = (flags: GuardFlag[]): boolean =>
  flags.includes('unverified_amount');

export const DISABLED_LINK_TEXT = {
  demo_number:
    'This lead has a fictional demo number, so no link is made. Copy the text to see how it would read.',
  no_phone: 'This lead has no phone number, so there is no WhatsApp link.',
  no_email: 'This lead has no email address, so there is no email link.',
} as const;
