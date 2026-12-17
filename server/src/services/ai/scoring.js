// The lead score. The model only EXTRACTS fields; this file turns them into a number with plain
// rules (PRD 11.2), so every point can be explained to the business owner and no prompt can
// talk its way to a higher score. Pure: no I/O, no clock.

export const HOT_MIN = 70;
export const WARM_MIN = 40;
export const MAX_SCORE = 100;

const INTENT_POINTS = { buy: 25, rent: 25, sell: 25, book: 25, enquire: 10 };
// The first three are the code buckets (utils/timelineParse.js); the older labels stay for form
// answers and leads stored before the parser existed.
const TIMELINE_POINTS = {
  within_2_weeks: 30,
  one_to_3_months: 20,
  three_to_6_months: 10,
  later: 5,
  immediate: 30,
  within_3_months: 20,
};

const INTENT_TEXT = {
  buy: 'wants to buy',
  rent: 'wants to rent',
  sell: 'wants to sell',
  book: 'wants to book',
  enquire: 'is enquiring',
};
const TIMELINE_TEXT = {
  within_2_weeks: 'needs it within 2 weeks',
  one_to_3_months: 'plans in 1 to 3 months',
  three_to_6_months: 'plans in 3 to 6 months',
  immediate: 'needs it immediately',
  within_3_months: 'plans within 3 months',
  later: 'plans for later',
};

const E164 = /^\+[1-9]\d{6,14}$/;
const MIN_PLACE_LENGTH = 3;

export function urgencyFor(score) {
  if (score >= HOT_MIN) return 'hot';
  if (score >= WARM_MIN) return 'warm';
  return 'cold';
}

// Case, accents, punctuation and spacing do not matter when comparing place names.
function foldPlace(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // Latin accents only: Indic vowel signs are marks too and must stay
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** True when any extracted location is the business city or one of its service areas. */
export function matchesServiceArea(locations, business) {
  const { city, serviceAreas } = business ?? {};
  const wanted = [city, ...(Array.isArray(serviceAreas) ? serviceAreas : [])]
    .filter((v) => typeof v === 'string')
    .map(foldPlace)
    .filter((v) => v.length >= MIN_PLACE_LENGTH);
  if (wanted.length === 0 || !Array.isArray(locations)) return false;
  return locations.some((loc) => {
    if (typeof loc !== 'string') return false;
    const f = foldPlace(loc);
    if (f.length < MIN_PLACE_LENGTH) return false;
    // Whole-word containment either way: "sector 70 mohali" ~ "sector 70", but "70" alone is too short
    // and "pune" must not match "punekar" style substrings.
    return wanted.some((w) => ` ${f} `.includes(` ${w} `) || ` ${w} `.includes(` ${f} `));
  });
}

// A specific requirement is the vertical's own detail (7.4): a property type that is not "other",
// bedrooms, a treatment or a course. The generic `requirement` string does not count.
function hasSpecificRequirement(x) {
  const filled = (v) => typeof v === 'string' && v.trim() !== '';
  if (filled(x.propertyType) && x.propertyType !== 'other') return true;
  if (Number.isInteger(x.bedrooms)) return true;
  return filled(x.treatment) || filled(x.course);
}

const hasBudget = (x) =>
  (Number.isSafeInteger(x.budgetMinPaise) && x.budgetMinPaise > 0) ||
  (Number.isSafeInteger(x.budgetMaxPaise) && x.budgetMaxPaise > 0);

/**
 * @param {object} input
 * @param {object} input.extracted  validated `ai.extracted`
 * @param {object} input.contact    `{ phone, email }` of the lead
 * @param {boolean} input.isSpam
 * @param {object} input.business   `{ city, serviceAreas }`
 * @returns {{ score: number, urgency: 'hot'|'warm'|'cold', reasons: string[] }}
 */
export function scoreLead({ extracted, contact, isSpam, business } = {}) {
  if (isSpam) return { score: 0, urgency: 'cold', reasons: ['Marked as spam, score is 0'] };

  const x = extracted ?? {};
  const parts = [];
  const add = (points, text) => parts.push({ points, text });

  const intent = INTENT_POINTS[x.intent];
  if (intent) add(intent, `Lead ${INTENT_TEXT[x.intent]}`);
  const timeline = TIMELINE_POINTS[x.timeline];
  if (timeline) add(timeline, `Lead ${TIMELINE_TEXT[x.timeline]}`);
  if (hasBudget(x)) add(15, 'A budget was given');
  if (matchesServiceArea(x.locations, business)) add(10, 'Location is in the business area');
  if (typeof contact?.phone === 'string' && E164.test(contact.phone)) add(10, 'Valid phone number');
  if (typeof contact?.email === 'string' && contact.email.trim() !== '') add(5, 'Email given');
  if (hasSpecificRequirement(x)) add(5, 'Specific requirement stated');

  const score = Math.min(
    MAX_SCORE,
    parts.reduce((sum, p) => sum + p.points, 0),
  );
  return {
    score,
    urgency: urgencyFor(score),
    reasons: parts.map((p) => `${p.text} (+${p.points})`),
  };
}
